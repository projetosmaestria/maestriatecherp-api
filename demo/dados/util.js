// Utilitários do gerador de dados fictícios: sorteio com semente fixa, documentos com dígito válido,
// conexão com o banco demo e chamadas à API demo.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
// Os bancos demo_* ficam sempre no MySQL local (o .env da API pode apontar para outra base de teste)
const DEMO_DB_HOST = process.env.DEMO_DB_HOST || '127.0.0.1';
const DEMO_DB_PORT = process.env.DEMO_DB_PORT || '3307';

const PREFIXO = process.env.DEMO_PREFIX || 'demo';
if (PREFIXO === 'engepad') throw new Error('O gerador nunca grava no banco engepad.');
const API = process.env.DEMO_API || 'http://localhost:3030';

// ---------- sorteio determinístico (mulberry32) ----------
let semente = 20261028;
function aleatorio() {
  semente |= 0; semente = (semente + 0x6D2B79F5) | 0;
  let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const inteiro = (min, max) => min + Math.floor(aleatorio() * (max - min + 1));
const escolher = (lista) => lista[Math.floor(aleatorio() * lista.length)];
const chance = (p) => aleatorio() < p;
const digitos = (n) => Array.from({ length: n }, () => inteiro(0, 9)).join('');
const embaralhar = (lista) => { const l = [...lista]; for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(aleatorio() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
const alguns = (lista, min, max) => embaralhar(lista).slice(0, inteiro(min, max));

// ---------- documentos ----------
function cpf() {
  let n;
  do { n = digitos(9); } while (/^(\d)\1+$/.test(n));
  const dv = (base) => { let s = 0; for (let i = 0; i < base.length; i++) s += Number(base[i]) * (base.length + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(n); const d2 = dv(n + d1);
  const c = n + d1 + d2;
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
}
function cnpj() {
  const n = digitos(8) + '0001';
  const dv = (base) => { const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < base.length; i++) s += Number(base[i]) * pesos[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(n); const d2 = dv(n + d1);
  const c = n + d1 + d2;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}
const celular = () => `(44) 9${inteiro(8, 9)}${digitos(3)}-${digitos(4)}`;
const fixo = () => `(44) 3${inteiro(0, 2)}${digitos(2)}-${digitos(4)}`;
const semAcento = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
const emailDe = (nome) => semAcento(nome).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().split(/\s+/).slice(0, 2).join('.') + '@exemplo.com.br';

// ---------- datas (relativas a hoje, ou a DEMO_DATA_BASE=AAAA-MM-DD para fixar) ----------
const BASE = process.env.DEMO_DATA_BASE ? new Date(process.env.DEMO_DATA_BASE + 'T12:00:00') : new Date();
function dia(deslocamento) {
  const d = new Date(BASE); d.setDate(d.getDate() + deslocamento);
  return d.toLocaleDateString('sv-SE');
}

// ---------- banco ----------
let conexao;
async function db() {
  if (!conexao) {
    const mysql = require('mysql2/promise');
    conexao = await mysql.createConnection({
      host: DEMO_DB_HOST, port: DEMO_DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
      charset: 'utf8mb4', dateStrings: true, multipleStatements: true,
    });
    await conexao.query("SET SESSION sql_mode = ''");
  }
  return conexao;
}
const T = (banco, tabela) => `\`${PREFIXO}_${banco}\`.\`${tabela}\``;
async function sql(texto, valores) {
  const [linhas] = await (await db()).query(texto, valores);
  return linhas;
}
/** INSERT de várias linhas (objetos com as mesmas chaves = colunas); devolve o primeiro id gerado. */
async function inserir(banco, tabela, linhas) {
  if (!linhas.length) return null;
  const colunas = Object.keys(linhas[0]);
  const r = await sql(`INSERT INTO ${T(banco, tabela)} (${colunas.map((c) => '`' + c + '`').join(',')}) VALUES ?`, [linhas.map((l) => colunas.map((c) => l[c]))]);
  return r.insertId;
}
async function existeTabela(banco, tabela) {
  const [l] = await sql('SELECT COUNT(*) qtd FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', [`${PREFIXO}_${banco}`, tabela]);
  return l.qtd > 0;
}

// ---------- API ----------
let cabecalhos = null;
async function prepararApi() {
  const { gerar, tokenAplicacao } = require('../token');
  const app = await tokenAplicacao();
  if (!app) throw new Error('Sem token de aplicação em parametro_api_sax (rode criar_bancos.sh).');
  cabecalhos = { 'Content-Type': 'application/json', 'token-api-sax': app, 'x-access-token': gerar(1) };
  const r = await fetch(API + '/auth/acesso', { headers: cabecalhos }).catch((e) => { throw new Error(`API demo fora do ar em ${API} (${e.message}). Rode demo/subir.sh.`); });
  const j = await r.json();
  if (j.supervisor !== 'S') throw new Error('O usuário 1 não está como supervisor na API demo: ' + JSON.stringify(j));
}
const falhas = [];
async function api(metodo, rota, corpo, { tolerar = false } = {}) {
  const r = await fetch(API + rota, { method: metodo, headers: cabecalhos, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  if (!r.ok) {
    const msg = `${metodo} ${rota} -> ${r.status}: ${String(typeof json === 'string' ? json : JSON.stringify(json)).slice(0, 300)}`;
    if (tolerar) { falhas.push(msg); return null; }
    throw new Error(msg);
  }
  return json;
}
/** POST multipart (arquivo): os cabeçalhos da API sem o Content-Type JSON. */
async function apiForm(rota, form) {
  const h = Object.fromEntries(Object.entries(cabecalhos).filter(([k]) => k.toLowerCase() !== 'content-type'));
  const r = await fetch(API + rota, { method: 'POST', headers: h, body: form });
  if (!r.ok) throw new Error(`POST ${rota} -> ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
const idDe = (resp, ...campos) => {
  for (const c of [...campos, 'codigo', 'id', 'ID', 'CODIGO']) {
    if (resp && resp[c] !== undefined) return Number(resp[c]);
    if (resp && resp.data && resp.data[c] !== undefined) return Number(resp.data[c]);
  }
  return null;
};

async function fechar() { if (conexao) await conexao.end(); }

module.exports = {
  PREFIXO, API, aleatorio, inteiro, escolher, chance, digitos, embaralhar, alguns,
  cpf, cnpj, celular, fixo, emailDe, semAcento, dia, db, T, sql, inserir, existeTabela,
  prepararApi, api, apiForm, idDe, falhas, fechar,
};
