// Licenças por grupo: assinaturas, códigos de ativação e limites do modo grátis
import fs from 'fs'
import crypto from 'crypto'
import { LIMITE_GRATIS_JOGOS, LIMITE_GRATIS_FIGURINHAS } from './config.js'

const ARQ = './licencas.json'
let dados = { grupos: {}, codigos: {}, pagamentos: {}, uso: {} }
try { dados = { ...dados, ...JSON.parse(fs.readFileSync(ARQ, 'utf8')) } } catch {}
export const salvar = () => fs.writeFileSync(ARQ, JSON.stringify(dados, null, 2))
export const db = () => dados

const DIA = 24 * 3600 * 1000
const hojeStr = () => new Date().toLocaleDateString('sv-SE') // AAAA-MM-DD no fuso do PC

// ---------- assinatura do grupo ----------
export function grupoAtivo(jid) {
  return (dados.grupos[jid]?.expira || 0) > Date.now()
}

export function expiraEm(jid) {
  return dados.grupos[jid]?.expira || 0
}

export function ativarGrupo(jid, dias, origem) {
  const g = (dados.grupos[jid] ??= { expira: 0, historico: [] })
  const base = Math.max(Date.now(), g.expira || 0) // renovação soma ao tempo que sobrou
  g.expira = base + dias * DIA
  g.avisoVencendo = false
  g.avisoVencido = false
  g.historico.push({ quando: Date.now(), dias, origem })
  salvar()
  return g.expira
}

export const formatarData = (ts) =>
  new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

// ---------- códigos de ativação ----------
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // sem 0/O/1/I para não confundir

export function gerarCodigo(dias) {
  let codigo
  do {
    const bytes = crypto.randomBytes(8)
    codigo = [...bytes].map((b) => ALFABETO[b % ALFABETO.length]).join('')
  } while (dados.codigos[codigo])
  dados.codigos[codigo] = { dias, criado: Date.now(), usadoPor: null, usadoEm: null }
  salvar()
  return codigo
}

// retorna { ok, msg, expira }
export function usarCodigo(codigoBruto, jid) {
  const codigo = (codigoBruto || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const c = dados.codigos[codigo]
  if (!c) return { ok: false, msg: '❌ Código inválido. Confira se digitou certinho.' }
  if (c.usadoPor) return { ok: false, msg: '❌ Esse código já foi usado.' }
  c.usadoPor = jid
  c.usadoEm = Date.now()
  const expira = ativarGrupo(jid, c.dias, `codigo:${codigo}`)
  return { ok: true, expira, dias: c.dias }
}

export function codigosLivres() {
  return Object.entries(dados.codigos).filter(([, c]) => !c.usadoPor)
}

// ---------- limites do modo grátis ----------
function usoHoje(jid) {
  const u = (dados.uso[jid] ??= { dia: hojeStr(), jogos: 0, figurinhas: 0 })
  if (u.dia !== hojeStr()) Object.assign(u, { dia: hojeStr(), jogos: 0, figurinhas: 0 })
  return u
}

const LIMITES = { jogos: LIMITE_GRATIS_JOGOS, figurinhas: LIMITE_GRATIS_FIGURINHAS }

// tenta consumir 1 uso grátis; grupos assinantes não têm limite
export function consumir(jid, tipo) {
  if (grupoAtivo(jid)) return { ok: true }
  const u = usoHoje(jid)
  if (u[tipo] >= LIMITES[tipo]) return { ok: false, limite: LIMITES[tipo] }
  u[tipo]++
  salvar()
  return { ok: true, restante: LIMITES[tipo] - u[tipo] }
}

export function restantesHoje(jid) {
  const u = usoHoje(jid)
  return { jogos: Math.max(0, LIMITES.jogos - u.jogos), figurinhas: Math.max(0, LIMITES.figurinhas - u.figurinhas) }
}

// ---------- indicações ----------
// dados.indicacoes = { codigos: { COD: jidDoGrupo }, grupos: { jid: { codigo, indicadoPor, indicadoEm, recompensado, ganhos } } }
function ind() {
  dados.indicacoes ??= { codigos: {}, grupos: {} }
  return dados.indicacoes
}

export function codigoIndicacao(jid) {
  const I = ind()
  const g = (I.grupos[jid] ??= { codigo: null, indicadoPor: null, ganhos: 0 })
  if (!g.codigo) {
    let c
    do {
      c = [...crypto.randomBytes(6)].map((b) => ALFABETO[b % ALFABETO.length]).join('')
    } while (I.codigos[c] || dados.codigos[c])
    g.codigo = c
    I.codigos[c] = jid
    salvar()
  }
  return g
}

// o grupo jid diz que foi indicado pelo código informado
export function registrarIndicacao(jid, codigoBruto, diasTeste) {
  const I = ind()
  const codigo = (codigoBruto || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const quemIndicou = I.codigos[codigo]
  if (!quemIndicou) return { ok: false, msg: '❌ Código de indicação inválido. Confira com quem te indicou.' }
  if (quemIndicou === jid) return { ok: false, msg: '😅 Um grupo não pode indicar ele mesmo!' }
  const g = (I.grupos[jid] ??= { codigo: null, indicadoPor: null, ganhos: 0 })
  if (g.indicadoPor) return { ok: false, msg: '❌ Este grupo já foi indicado antes.' }
  if ((dados.grupos[jid]?.historico || []).length) {
    return { ok: false, msg: '❌ A indicação vale só para grupos que nunca tiveram premium.' }
  }
  g.indicadoPor = quemIndicou
  g.indicadoEm = Date.now()
  g.recompensado = false
  const expira = ativarGrupo(jid, diasTeste, `teste-indicacao:${codigo}`)
  return { ok: true, expira, quemIndicou }
}

// chamada quando um grupo paga: recompensa quem indicou (só na 1ª vez)
export function recompensarIndicacao(jid, diasBonus) {
  const I = ind()
  const g = I.grupos[jid]
  if (!g?.indicadoPor || g.recompensado) return null
  g.recompensado = true
  const ref = (I.grupos[g.indicadoPor] ??= { codigo: null, indicadoPor: null, ganhos: 0 })
  ref.ganhos = (ref.ganhos || 0) + 1
  const expira = ativarGrupo(g.indicadoPor, diasBonus, `bonus-indicacao:${jid}`)
  salvar()
  return { jid: g.indicadoPor, expira, ganhos: ref.ganhos }
}

export function estatisticasIndicacao(jid) {
  const I = ind()
  const indicados = Object.values(I.grupos).filter((g) => g.indicadoPor === jid)
  return { indicados: indicados.length, pagaram: indicados.filter((g) => g.recompensado).length }
}

export function totalIndicacoes() {
  const gs = Object.values(ind().grupos)
  return { indicados: gs.filter((g) => g.indicadoPor).length, pagaram: gs.filter((g) => g.recompensado).length }
}
