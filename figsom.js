// ---------- FIGURINHA COM SOM (formato oficial do WhatsApp, nov/2026) ----------
// Uma figurinha com som é uma figurinha normal (StickerMessage) que leva um AudioMessage
// completo dentro dela, no campo 26 do protobuf. A versão do Baileys usada pelo bot ainda não
// conhece esse campo, então este módulo "ensina" o codificador: quando a figurinha foi
// registrada aqui (pela impressão digital do arquivo, fileSha256), o áudio é anexado no campo 26.
// Todas as outras figurinhas continuam exatamente como antes.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import ffmpegPath from 'ffmpeg-static'
import { proto, prepareWAMessageMedia, generateWAMessageFromContent } from '@whiskeysockets/baileys'

const CAMPO_AUDIO = 26
const TAG_AUDIO = (CAMPO_AUDIO << 3) | 2 // campo 26, tipo "bytes"
const MIME_AUDIO = 'audio/ogg; codecs=opus'
const VALIDADE_MS = 60 * 60 * 1000 // o WhatsApp pode pedir para reenviar; o áudio precisa ir junto de novo

const audiosPendentes = new Map() // fileSha256 (base64) -> { bytes, ate }
const chave = (sha) => Buffer.from(sha).toString('base64')

function limparVencidos() {
  const agora = Date.now()
  for (const [k, v] of audiosPendentes) if (v.ate < agora) audiosPendentes.delete(k)
}

// instala o "remendo" no codificador uma única vez
const MARCA = Symbol.for('zipzap.figsom.patch')
const Sticker = proto.Message.StickerMessage
if (!Sticker.encode[MARCA]) {
  const original = Sticker.encode
  const remendado = function (message, writer) {
    const w = original.call(this, message, writer)
    try {
      if (message?.fileSha256) {
        const reg = audiosPendentes.get(chave(message.fileSha256))
        if (reg && reg.ate > Date.now()) w.uint32(TAG_AUDIO).bytes(reg.bytes)
      }
    } catch (e) {
      console.error('Figurinha com som: não consegui anexar o áudio:', e.message)
    }
    return w
  }
  remendado[MARCA] = true
  Sticker.encode = remendado
}

function ffmpeg(args, paraBuffer = false) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args)
    const partes = []
    let erro = ''
    if (paraBuffer) p.stdout.on('data', (d) => partes.push(d))
    p.stderr.on('data', (d) => { erro += d })
    p.on('close', (code) => (code === 0 ? resolve(paraBuffer ? Buffer.concat(partes) : undefined) : reject(new Error(erro.slice(-300)))))
  })
}

// duração do vídeo em segundos (lida do próprio ffmpeg)
async function duracaoDoVideo(arquivo) {
  try { await ffmpeg(['-i', arquivo]) } catch (e) {
    const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(e.message + '')
    if (m) return (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3])
  }
  return null
}

// áudio no formato que o WhatsApp toca: Ogg/Opus, mono, 48 kHz, exatamente com a duração pedida
async function extrairAudio(entrada, saida, segundos) {
  const s = segundos.toFixed(3)
  const wav = saida + '.wav'
  await ffmpeg(['-y', '-i', entrada, '-vn', '-map', '0:a:0', '-af', `aresample=48000:first_pts=0,apad=whole_dur=${s}`,
    '-ac', '1', '-c:a', 'pcm_s16le', '-t', s, wav])
  try {
    await ffmpeg(['-y', '-i', wav, '-c:a', 'libopus', '-b:a', '32k', '-map_metadata', '-1', saida])
  } finally {
    fs.rmSync(wav, { force: true })
  }
}

// as 64 barrinhas de volume que o WhatsApp desenha
async function ondaDoAudio(arquivo) {
  const pcm = await ffmpeg(['-i', arquivo, '-vn', '-f', 's16le', '-ac', '1', '-ar', '8000', '-'], true)
  const amostras = Math.floor(pcm.length / 2)
  const barras = new Array(64).fill(0)
  if (!amostras) return Uint8Array.from(barras)
  const porBarra = Math.max(1, Math.floor(amostras / 64))
  for (let b = 0; b < 64; b++) {
    const de = b * porBarra, ate = Math.min(amostras, de + porBarra)
    let soma = 0
    for (let i = de; i < ate; i++) soma += Math.abs(pcm.readInt16LE(i * 2))
    barras[b] = ate > de ? soma / (ate - de) : 0
  }
  const pico = Math.max(...barras) || 1
  return Uint8Array.from(barras.map((v) => Math.round((v / pico) * 100)))
}

// O vídeo tem som? (sem trilha de áudio o ffmpeg falha no -map 0:a:0)
export async function temAudio(entrada) {
  try { await ffmpeg(['-i', entrada]) } catch (e) { return /Audio:/.test(e.message + '') }
  return false
}

/**
 * Monta e envia uma figurinha com som.
 * @param sock         conexão do Baileys
 * @param jid          conversa de destino
 * @param videoBuffer  vídeo original (para tirar o som)
 * @param webp         figurinha animada já pronta (WebP 512x512)
 * @param duracaoFig   quantos segundos de vídeo viraram figurinha
 * @param quoted       mensagem a responder (opcional)
 * @returns true se mandou com som; false se o vídeo não tinha som
 */
export async function enviarFigurinhaComSom(sock, jid, videoBuffer, webp, duracaoFig, quoted) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'figsom-'))
  const entrada = path.join(tmp, 'entrada.mp4')
  const ogg = path.join(tmp, 'som.ogg')
  fs.writeFileSync(entrada, videoBuffer)
  try {
    if (!(await temAudio(entrada))) return false
    const total = (await duracaoDoVideo(entrada)) || duracaoFig
    const segundos = Math.max(1, Math.min(duracaoFig, total))
    await extrairAudio(entrada, ogg, segundos)
    const onda = await ondaDoAudio(ogg)

    const subirAudio = await prepareWAMessageMedia(
      { audio: fs.readFileSync(ogg), mimetype: MIME_AUDIO, seconds: Math.round(segundos) },
      { upload: sock.waUploadToServer })
    const subirFig = await prepareWAMessageMedia(
      { sticker: webp, isAnimated: true },
      { upload: sock.waUploadToServer })

    const a = subirAudio.audioMessage
    const bytesAudio = proto.Message.AudioMessage.encode(proto.Message.AudioMessage.create({
      url: a.url,
      mimetype: MIME_AUDIO,
      fileSha256: a.fileSha256,
      fileLength: a.fileLength,
      seconds: Math.max(1, Math.round(segundos)),
      ptt: true,
      mediaKey: a.mediaKey,
      fileEncSha256: a.fileEncSha256,
      directPath: a.directPath,
      mediaKeyTimestamp: a.mediaKeyTimestamp || Math.floor(Date.now() / 1000),
      waveform: onda
    })).finish()

    const fig = subirFig.stickerMessage
    fig.isAnimated = true
    fig.width = 512
    fig.height = 512

    limparVencidos()
    audiosPendentes.set(chave(fig.fileSha256), { bytes: bytesAudio, ate: Date.now() + VALIDADE_MS })

    const eu = jid.endsWith('@lid') && sock.user?.lid ? sock.user.lid : sock.user?.id
    const msg = generateWAMessageFromContent(jid, { stickerMessage: fig }, { quoted, userJid: eu })
    await sock.relayMessage(jid, msg.message, { messageId: msg.key.id })
    return true
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

// usado no teste: confere se o áudio foi parar dentro da figurinha
export function audioEmbutido(mensagemCodificada) {
  const campos = lerCampos(mensagemCodificada)
  const fig = campos.find((c) => c.campo === 26 && c.bytes)
  if (!fig) return null
  const dentro = lerCampos(fig.bytes).find((c) => c.campo === CAMPO_AUDIO && c.bytes)
  return dentro ? dentro.bytes.length : null
}

function lerCampos(buf) {
  const out = []
  let i = 0
  const varint = () => { let r = 0, s = 0, b; do { b = buf[i++]; r += (b & 0x7f) * 2 ** s; s += 7 } while (b & 0x80); return r }
  while (i < buf.length) {
    const tag = varint(), campo = Math.floor(tag / 8), tipo = tag & 7
    if (tipo === 0) { varint(); out.push({ campo }) } else if (tipo === 2) { const n = varint(); out.push({ campo, bytes: buf.subarray(i, i + n) }); i += n } else if (tipo === 1) { i += 8; out.push({ campo }) } else if (tipo === 5) { i += 4; out.push({ campo }) } else break
  }
  return out
}
