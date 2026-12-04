const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');

/*
 * Peças comuns da conferência do SAX Separação pela API (módulo /conferencia).
 * Plano: sax-separacao/docs/planejamento_api.md; decisões: saxweb-ia/decisoes/vendas/separacao_conferencia.md.
 *
 * Todo SQL vai pela conexão do banco principal com o nome completo dos bancos (principal, publico, xlog), como o
 * restante da API: assim a abertura, a gravação e o cancelamento ficam numa transação só.
 */

// Trava "um operador por pedido" (principal.separacao_trava): o SAX Separação manda o sinal a cada 30 s e a trava
// vale 120 s depois do último sinal (decisão de 17/11/2026: trava de 2 minutos).
const SINAL_S = 30;
const VALIDADE_S = 120;
const EPSILON = 0.0000001;

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const XLOG = () => `${P()}_xlog`;

const consultar = (sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const primeira = async (sql, replacements = {}, transaction = null) => (await consultar(sql, replacements, transaction))[0] || null;
const executar = (sql, replacements = {}, transaction = null) => db.query(sql, { replacements, transaction });
/** INSERT devolvendo o ID gerado. */
async function inserir(sql, replacements = {}, transaction = null) {
	const r = await db.query(sql, { type: QueryTypes.INSERT, replacements, transaction });
	return Array.isArray(r) ? Number(r[0]) : Number(r);
}
/** UPDATE/DELETE devolvendo as linhas afetadas. */
async function afetadas(sql, replacements = {}, transaction = null) {
	const r = await db.query(sql, { replacements, transaction });
	const meta = Array.isArray(r) ? r[1] ?? r[0] : r;
	if (meta && typeof meta === 'object' && 'affectedRows' in meta) return Number(meta.affectedRows);
	if (Array.isArray(r) && r[0] && typeof r[0] === 'object' && 'affectedRows' in r[0]) return Number(r[0].affectedRows);
	return Number(meta) || 0;
}
const transacao = () => db.transaction();

/** Erro com status HTTP e código estável para o SAX Separação decidir o que fazer. */
class ErroConferencia extends Error {
	constructor(status, codigo, mensagem, dados = {}) {
		super(mensagem);
		this.status = status;
		this.codigo = codigo;
		this.dados = dados;
	}
}

const tabelaNaoExiste = (e) => /doesn't exist|ER_NO_SUCH_TABLE|1146/i.test(String((e && (e.original && e.original.message)) || (e && e.message) || ''));
const colunaNaoExiste = (e) => /Unknown column|ER_BAD_FIELD_ERROR|1054/i.test(String((e && (e.original && e.original.message)) || (e && e.message) || ''));

const n = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const x = parseFloat(String(v ?? '').replace(',', '.'));
	return Number.isFinite(x) ? x : 0;
};
const inteiro = (v) => {
	const x = parseInt(helper.verificarDecodificarPk(v), 10);
	return Number.isFinite(x) ? x : 0;
};
/** Inteiro que não é chave (sequência do item, contadores). */
const int = (v) => {
	const x = parseInt(v, 10);
	return Number.isFinite(x) ? x : 0;
};
const arred = (v, casas = 7) => Math.round(n(v) * 10 ** casas) / 10 ** casas;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const cortar = (v, tam) => texto(v).slice(0, tam);
const sim = (v, padrao = false) => {
	const t = texto(v).toUpperCase();
	if (!t) return padrao;
	return t === 'S' || t === 'SIM' || t === 'TRUE' || t === '1';
};
const marcado = (v) => v === true || v === 1 || ['S', 's', 'true', '1', 'sim'].includes(String(v ?? ''));

/** Quantidade como o SAX Separação grava nos logs do desktop (formatarQtde: inteiro sem casas, vírgula decimal). */
function formatarQtde(v, casas = 2) {
	const a = arred(v);
	if (Math.abs(a - Math.round(a)) < EPSILON) return String(Math.round(a));
	let s = a.toFixed(casas < 2 ? 2 : casas);
	if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
	return s.replace('.', ',');
}
/** Número com vírgula e casas fixas (volumes: "12,50"). */
const decimalBr = (v, casas = 2) => n(v).toFixed(casas).replace('.', ',');

/** Estação e versão do SAX Separação (headers x-estacao e x-versao-app) e a origem dos logs. */
function estacao(req) {
	const h = (req && req.headers) || {};
	return { estacao: cortar(h['x-estacao'], 60), versao: cortar(h['x-versao-app'], 20) };
}
/** Prepara o req para os logs: COMPUTADOR = "SAX SEPARACAO <estação>" (como o SAX Separação grava hoje). */
function marcarOrigem(req) {
	if (!req) return;
	const { estacao: e } = estacao(req);
	req.origemAuditoria = 'SAX_SEPARACAO';
	req.computadorAuditoria = cortar(`MaestriaTech SEPARACAO ${e}`, 30);
}

/** Data e hora local para o banco (o servidor da API usa o fuso da empresa, como o restante da API). */
function agoraSql(d = new Date()) {
	const z = (x) => String(x).padStart(2, '0');
	return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}
const dataSql = (v) => {
	if (!v) return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : agoraSql(v);
	const t = String(v);
	return t.startsWith('0000') ? null : t.slice(0, 19);
};

/** Linha avulsa na tabela `log` do desktop, dentro da transação (TCAD.Log: ação 2 = gravação, 5 = informação). */
async function logDesktop(t, req, apelido, acao, historico) {
	const d = new Date();
	const [data, hora] = agoraSql(d).split(' ');
	await executar(`INSERT INTO ${XLOG()}.log (APELIDO, COMPUTADOR, DATA, HORA, ACAO, HISTORICO) VALUES (:apelido, :computador, :data, :hora, :acao, :historico)`, {
		apelido: cortar(apelido, 20), computador: cortar((req && req.computadorAuditoria) || 'MaestriaTech SEPARACAO', 30), data, hora, acao: String(acao), historico,
	}, t);
}

/** Apelido (ou nome) do colaborador. */
async function apelidoDe(codigo, t = null) {
	const id = Number(codigo) || 0;
	if (id <= 0) return '';
	const r = await primeira(`SELECT APELIDO, NOME FROM ${PUB()}.cad_vend WHERE CODIGO = :id`, { id }, t);
	const ap = texto(r && r.APELIDO);
	if (ap) return ap;
	return texto(r && r.NOME) || `Usuário ${id}`;
}

/*
 * Permissões: supervisor e acesso restrito passam (helper.verificarPermissao). A mensagem de 403 traz o caminho de
 * liberação com o nome da função do catálogo (permissoes_funcoes), em texto simples (o SAX Separação não é HTML).
 */
const CAMINHO = 'Cadastros > Colaboradores > Configurar Permissões';
const NOMES_PADRAO = {
	'019.35': '019 - Vendas - Pedidos > Separar produtos com Leitor',
	'019.19': '019 - Vendas - Pedidos > Alterar Setor na separação',
	'019.20': '019 - Vendas - Pedidos > Separar prod. sem estoque',
	'580.02': '580 - Vendas - Separação de pedidos > Finalizar a separação de mercadorias sem separar todos os produtos do pedido',
	'580.04': '580 - Vendas - Separação de pedidos > Separar pedido fora dos status disponíveis',
	'580.05': '580 - Vendas - Separação de pedidos > Digitar o código do produto na conferência',
	'433.113': '433 - Integrações MaestriaTech > Permitir informar volumes na cotação de frete',
};
async function nomePermissao(codigo) {
	try {
		const r = await primeira(`SELECT ITEM_CODIGO, ITEM_NOME, ITEM FROM ${PRI()}.permissoes_funcoes WHERE ITEM_IDX = :c LIMIT 1`, { c: codigo });
		if (r && texto(r.ITEM)) return `${texto(r.ITEM_CODIGO)} - ${texto(r.ITEM_NOME) || 'Integrações MaestriaTech'} > ${texto(r.ITEM)}`;
	} catch (e) { /* catálogo indisponível: vale o nome conhecido */ }
	return NOMES_PADRAO[codigo] || codigo;
}
async function temPermissao(req, codigo) {
	if (req && (req.restrito || req.supervisor === 'S')) return true;
	return helper.verificarPermissao(codigo, req && req.userId);
}
async function erroPermissao(codigo, acao) {
	const nome = await nomePermissao(codigo);
	return new ErroConferencia(403, 'sem_permissao', `Você não tem permissão para ${acao}. Peça a liberação em ${CAMINHO} > ${nome} (${codigo}).`, { permissao: codigo, caminho: `${CAMINHO} > ${nome}` });
}
async function exigirPermissao(req, codigo, acao) {
	if (!(await temPermissao(req, codigo))) throw await erroPermissao(codigo, acao);
}

module.exports = {
	SINAL_S, VALIDADE_S, EPSILON,
	P, PRI, PUB, XLOG,
	consultar, primeira, executar, inserir, afetadas, transacao,
	ErroConferencia, tabelaNaoExiste, colunaNaoExiste,
	n, inteiro, int, arred, texto, cortar, sim, marcado, formatarQtde, decimalBr,
	estacao, marcarOrigem, agoraSql, dataSql, logDesktop, apelidoDe,
	nomePermissao, temPermissao, erroPermissao, exigirPermissao,
};
