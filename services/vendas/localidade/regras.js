const b = require('../../financeiro/baixa/banco');

/*
 * Localidades (municípios) — SAX desktop: _Shared/Localidades.pas e CadLocalidade.pas, permissão 369. Funções puras:
 * código IBGE, conferência do que a tela manda e o plano da "Conferência com o IBGE". Quem lê e grava é
 * consulta.js / gravacao.js; a lista oficial vem de ibge.js.
 */

const LOCALIDADES = ['CAPITAL', 'INTERIOR'];
const LIMITE_NOME = 50;
// Código especial da NF-e para o exterior (cadastro "EXTERIOR"): não é município do IBGE e não pode sair
const IBGE_EXTERIOR = '9999999';
// As 27 capitais (código IBGE), conferidas na lista oficial
const CAPITAIS = new Set(['1100205', '1200401', '1302603', '1400100', '1501402', '1600303', '1721000', '2111300', '2211001', '2304400', '2408102', '2507507',
	'2611606', '2704302', '2800308', '2927408', '3106200', '3205309', '3304557', '3550308', '4106902', '4205407', '4314902', '5002704', '5103403', '5208707', '5300108']);

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const maiusculas = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
/** Para comparar nomes sem acento, pontuação e espaços. */
const comparavel = (v) => maiusculas(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');

/** Chave interna gravada pelo desktop a partir do IBGE: UF (2), CODIGO (4) e DIGITO (1). */
const chave = (ibge) => ({ UF: ibge.slice(0, 2), CODIGO: ibge.slice(2, 6), DIGITO: ibge.slice(6, 7) });

function numero(v) {
	if (v === undefined || v === null || String(v).trim() === '') return null;
	if (typeof v === 'number') return v;
	const t = String(v).trim();
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}

/**
 * Localidade conferida a partir do corpo da tela. Nova: nome, UF (código do estado, 2 dígitos), IBGE (7 dígitos que
 * começam pelo código do estado). Alteração: só localidade e distância, como no desktop.
 */
function normalizar(d = {}, { novo, ufCodigo = null, temDistancia = true }) {
	const problemas = [];
	const saida = { CAPITAL_INTERIOR: LOCALIDADES.includes(d.localidade) ? d.localidade : 'INTERIOR' };
	if (temDistancia) {
		const km = numero(d.distancia_km);
		if (km !== null && (!Number.isFinite(km) || km < 0 || km > 999999999)) problemas.push('Informe a distância em km (0 ou mais).');
		saida.DISTANCIA_KM = km === null || !Number.isFinite(km) ? null : Math.round(km * 100) / 100;
	}
	if (novo) {
		const nome = maiusculas(d.nome);
		const ibge = String(d.ibge ?? '').replace(/\D/g, '');
		if (!nome) problemas.push('Informe o nome.');
		else if (nome.length > LIMITE_NOME) problemas.push(`O nome vai até ${LIMITE_NOME} caracteres.`);
		if (!ufCodigo) problemas.push('Escolha o estado.');
		if (!/^\d{7}$/.test(ibge)) problemas.push('Informe o código IBGE do município (7 dígitos).');
		else if (ibge === IBGE_EXTERIOR) problemas.push('O código 9999999 é o do exterior, que já está cadastrado.');
		else if (ufCodigo && !ibge.startsWith(ufCodigo)) problemas.push(`O código IBGE de um município deste estado começa por ${ufCodigo}.`);
		Object.assign(saida, { NOME: nome, CODIGO_IBGE: ibge, ...(/^\d{7}$/.test(ibge) ? chave(ibge) : {}) });
	}
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return saida;
}

/**
 * Plano da conferência com o IBGE. `locais` = [{ ID, NOME, CODIGO_IBGE, CAPITAL_INTERIOR, SIGLA }], `oficiais` =
 * [{ ibge, nome, uf }]. Devolve { faltam, nomes, capitais, fora_ibge }: o que falta cadastrar, os nomes diferentes do
 * oficial (`so_grafia` quando só muda acento ou pontuação), as capitais a marcar (e marcadas sem ser capital) e os
 * cadastros com código que o IBGE não conhece (só informação).
 */
function planejarConferencia(locais, oficiais) {
	const porIbge = new Map(locais.map((l) => [String(l.CODIGO_IBGE), l]));
	const oficial = new Map(oficiais.map((o) => [String(o.ibge), o]));
	const faltam = oficiais.filter((o) => !porIbge.has(String(o.ibge)))
		.map((o) => ({ ibge: String(o.ibge), nome: maiusculas(o.nome), uf: o.uf, capital: CAPITAIS.has(String(o.ibge)) }))
		.sort((x, y) => x.uf.localeCompare(y.uf) || x.nome.localeCompare(y.nome));
	const nomes = [];
	const capitais = [];
	const foraIbge = [];
	for (const l of locais) {
		const ibge = String(l.CODIGO_IBGE);
		if (ibge === IBGE_EXTERIOR) continue;
		const o = oficial.get(ibge);
		if (!o) { foraIbge.push({ id: Number(l.ID), nome: l.NOME, ibge, uf: l.SIGLA || '' }); continue; }
		const nomeOficial = maiusculas(o.nome);
		if (nomeOficial !== maiusculas(l.NOME)) nomes.push({ id: Number(l.ID), ibge, uf: o.uf, atual: l.NOME, oficial: nomeOficial, so_grafia: comparavel(nomeOficial) === comparavel(l.NOME) });
		const ehCapital = CAPITAIS.has(ibge);
		if (ehCapital !== (l.CAPITAL_INTERIOR === 'CAPITAL')) capitais.push({ id: Number(l.ID), ibge, uf: o.uf, nome: l.NOME, para: ehCapital ? 'CAPITAL' : 'INTERIOR' });
	}
	return { faltam, nomes, capitais, fora_ibge: foraIbge };
}

module.exports = { LOCALIDADES, LIMITE_NOME, IBGE_EXTERIOR, CAPITAIS, erro, maiusculas, comparavel, chave, numero, normalizar, planejarConferencia };
