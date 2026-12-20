import { Result } from 'effect';
import { SHARED_LIMITS } from '#lib/features/trip/index.js';
import {
  changesFor,
  FILE_LIMIT,
  readPacket,
  unresolved,
  type Changes,
  type CrewSource,
  type Signal
} from './nearby';

export const crewKey = (source: CrewSource | null) =>
  source &&
  JSON.stringify([
    source.owner,
    source.session.sessionId,
    source.session.membershipGen,
    source.session.memberRev
  ]);

const messageSize = (raw: string) => new TextEncoder().encode(raw).length;

const pairCode = async (pc: RTCPeerConnection) => {
  const keys = [pc.localDescription, pc.remoteDescription].map(
    (description) =>
      description?.sdp.match(/^a=fingerprint:sha-256 (.+)$/im)?.[1]
  );
  if (!keys[0] || !keys[1]) return null;
  const encoded = new TextEncoder().encode(
    keys.sort((a, b) => String(a).localeCompare(String(b))).join('/')
  );
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest, 0, 4), (byte) =>
    byte.toString(16).padStart(2, '0')
  )
    .join('')
    .toUpperCase();
};

type Phase =
  | 'files'
  | 'preparing'
  | 'offer'
  | 'answer'
  | 'connecting'
  | 'compare'
  | 'waiting'
  | 'sharing';

export class NearbyLink {
  phase = $state<Phase>('files');
  #packets = $state.raw<readonly Changes[]>([]);
  get received() {
    return this.#packets.filter((packet) => packet.rows.length > 0);
  }
  get emptyPreview() {
    return this.#packets.length > 0 && this.received.length === 0;
  }
  receipt = $state('');
  error = $state('');
  code = $state('');
  #signal: Signal | null = null;
  #pc: RTCPeerConnection | null = null;
  #channel: RTCDataChannel | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #phone = crypto.randomUUID();
  #peerApproved = false;
  #peer: string | null = null;
  #sentId: string | null = null;
  #sentRows = '';
  #sequence = 0;
  #generation = 0;
  readonly #source: () => CrewSource | null;

  constructor(read: () => CrewSource | null) {
    const key = crewKey(read());
    this.#source = () => {
      const source = read();
      return crewKey(source) === key ? source : null;
    };
  }

  close(error = '') {
    this.#generation++;
    clearTimeout(this.#timer);
    const pc = this.#pc;
    this.#pc = null;
    this.#channel = null;
    pc?.close();
    this.phase = 'files';
    this.#signal = null;
    this.#packets = [];
    this.#sentId = null;
    this.#sentRows = '';
    this.#peerApproved = false;
    this.#peer = null;
    this.receipt = '';
    this.error = error;
    this.code = '';
  }

  #envelope({ session }: CrewSource) {
    return {
      format: 'krab-crew-1' as const,
      sessionId: session.sessionId,
      memberRev: session.memberRev,
      from: this.#phone
    };
  }

  #changes(source: CrewSource, rows: Changes['rows']): Changes {
    const id = crypto.randomUUID();
    this.#sequence++;
    this.#sentId = id;
    this.#sentRows = JSON.stringify(rows);
    this.receipt = 'Waiting for receipt';
    return {
      ...this.#envelope(source),
      type: 'changes',
      id,
      name: source.session.displayName,
      sequence: this.#sequence,
      at: Date.now(),
      rev: source.confirmed.rev,
      rows,
      receipts: this.#packets.map((packet) => packet.id)
    };
  }

  file(): File | null {
    const source = this.#source();
    if (!source) return null;
    const packet = this.#signal ?? this.#changes(source, changesFor(source));
    const file = new File(
      [JSON.stringify(packet)],
      'krab-' + packet.type + '.txt',
      { type: 'text/plain' }
    );
    if (
      file.size <= FILE_LIMIT &&
      (packet.type !== 'changes' || packet.rows.length <= 2048)
    )
      return file;
    this.error = 'Too many changes';
    this.receipt = '';
    return null;
  }

  refresh() {
    const source = this.#source();
    if (!source) {
      this.close();
      return;
    }
    this.#packets = this.#packets.map((packet) => unresolved(packet, source));
    if (this.phase !== 'sharing' && !this.#sentId) return;
    const rows = changesFor(source);
    if (this.#sentRows === JSON.stringify(rows)) return;
    if (this.phase === 'sharing') {
      this.#send(JSON.stringify(this.#changes(source, rows)));
    } else {
      this.#sentId = null;
      this.receipt = '';
    }
  }

  #accept(packet: Changes, source: CrewSource) {
    const previous = this.#packets.find((other) => other.from === packet.from);
    if (previous && packet.sequence <= previous.sequence) {
      this.error = 'Older changes ignored';
      return false;
    }
    if (!previous && this.#packets.length >= SHARED_LIMITS.maxMembers) {
      this.error = 'Clear previews before adding crew';
      return false;
    }
    this.#packets = [
      ...this.#packets.filter((other) => other.from !== packet.from),
      unresolved(packet, source)
    ];
    if (this.#sentId && packet.receipts.includes(this.#sentId))
      this.receipt = 'Receipt received';
    return true;
  }

  async open(file: File) {
    const gen = this.#generation;
    const raw =
      file.size <= FILE_LIMIT ? await file.text().catch(() => null) : null;
    const source = this.#source();
    if (gen !== this.#generation || !source) return;
    const packet = readPacket(raw, source.session, this.#phone);
    if (!packet) {
      this.error = 'Check crew and file';
      return;
    }
    this.error = '';
    if (packet.type === 'changes' && this.phase === 'files') {
      this.#accept(packet, source);
    } else if (packet.type === 'offer' && this.phase === 'files') {
      await this.start(packet);
    } else if (packet.type === 'answer' && this.#pc && this.phase === 'offer') {
      this.#peer = packet.from;
      this.phase = 'connecting';
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        this.close('Use a crew file');
      }, 15_000);
      const pc = this.#pc;
      await pc
        .setRemoteDescription({ type: 'answer', sdp: packet.sdp })
        .catch(() => {
          if (this.#pc === pc) this.close('Invalid reply');
        });
    } else this.error = 'Unexpected crew file';
  }

  async start(offer?: Signal) {
    this.close();
    const source = this.#source();
    if (!source) return;
    const gen = this.#generation;
    this.phase = 'preparing';
    this.#peer = offer?.from ?? null;
    await this.#connect(source, offer).catch(() => {
      if (gen === this.#generation) this.close('Pairing unavailable');
    });
  }

  async #connect(source: CrewSource, offer?: Signal) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.#pc = pc;
    this.#timer = setTimeout(() => {
      this.close('Pairing timed out');
    }, 180_000);
    const disconnect = () => {
      if (this.#pc === pc) this.close('Connection lost');
    };
    pc.onconnectionstatechange = () => {
      if (['closed', 'failed', 'disconnected'].includes(pc.connectionState))
        disconnect();
    };
    const channel = pc.createDataChannel('krab', { negotiated: true, id: 0 });
    this.#channel = channel;
    channel.onerror = disconnect;
    channel.onclose = disconnect;
    channel.onopen = () => {
      void this.#connected(pc).catch(disconnect);
    };
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (this.#pc === pc) this.#receive(event.data);
    };
    pc.onicegatheringstatechange = () => {
      if (
        pc !== this.#pc ||
        pc.iceGatheringState !== 'complete' ||
        this.phase !== 'preparing'
      )
        return;
      const sdp = pc.localDescription?.sdp;
      if (!sdp?.includes('a=candidate:')) {
        this.close('No local network');
        return;
      }
      const type = offer ? 'answer' : 'offer';
      this.#signal = { ...this.#envelope(source), type, sdp };
      this.phase = type;
    };
    if (offer) await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
    await pc.setLocalDescription(
      offer ? await pc.createAnswer() : await pc.createOffer()
    );
  }

  async #connected(pc: RTCPeerConnection) {
    const code = await pairCode(pc);
    if (this.#pc !== pc) return;
    if (!code || !this.#source()) {
      this.close('Pairing failed');
      return;
    }
    clearTimeout(this.#timer);
    this.code = code;
    this.phase = 'compare';
  }

  confirm() {
    if (this.phase !== 'compare') return;
    this.phase = 'waiting';
    this.#send('approved');
    this.#shareIfReady();
  }

  #shareIfReady() {
    if (this.phase !== 'waiting' || !this.#peerApproved) return;
    this.phase = 'sharing';
    this.refresh();
  }

  #receive(raw: unknown) {
    const source = this.#source();
    if (!source || typeof raw !== 'string') {
      this.close('Unexpected crew data');
      return;
    }
    if (raw === 'approved') {
      this.#peerApproved = true;
      this.#shareIfReady();
      return;
    }
    if (this.phase !== 'sharing') {
      this.close('Unconfirmed peer');
      return;
    }
    if (this.#sentId && raw === 'received:' + this.#sentId) {
      this.receipt = 'Receipt received';
      return;
    }
    if (raw.startsWith('received:')) return;
    const packet = readPacket(raw, source.session, this.#phone);
    if (packet?.type !== 'changes' || packet.from !== this.#peer) {
      this.close('Check crew identity');
      return;
    }
    if (!this.#accept(packet, source)) {
      this.close(this.error);
      return;
    }
    this.#send('received:' + packet.id);
  }

  #send(raw: string) {
    const channel = this.#channel;
    if (channel?.readyState !== 'open') {
      this.close('Connection lost');
      return;
    }
    if (messageSize(raw) > 60_000) {
      this.close('Use a crew file');
      return;
    }
    if (
      Result.isFailure(
        Result.try(() => {
          channel.send(raw);
        })
      )
    )
      this.close('Transfer failed');
  }
}
