/*
 * Mala direta de veículos (SAX desktop: TForm_EtiqVeiculos, Utilitários > Etiquetas > 318 - Veículos): regras puras,
 * testadas sem banco. A consulta fica em ./consulta.js.
 *
 * Diferenças intencionais em relação ao desktop (docs/mala_direta/03_levantamento_veiculos.md):
 *   - SQL com parâmetros;
 *   - atividade por EXISTS (o JOIN com cli_ativ repetia o veículo a cada atividade do cliente);
 *   - combustível pelas grafias que os dois sistemas gravam (com e sem acento) e com o elétrico do SAX Web;
 *   - busca por placa, modelo, marca, frota ou cliente, que o desktop não tinha.
 */
const { texto, inteiro, opcao, condicaoTexto, conferirProblemas } = require('../comum');

const PESSOAS = { TODAS: 'Todas', FISICA: 'Física', JURIDICA: 'Jurídica' };
const ATIVOS = { TODOS: 'Todos', S: 'Sim', N: 'Não' };
const COMBUSTIVEIS = {
	TODOS: 'Todos', ALCOOL: 'Álcool', BI_COMBUSTIVEL: 'Bi-combustível', DIESEL: 'Diesel', GASOLINA: 'Gasolina', GNV: 'GNV (gás natural)', ELETRICO: 'Elétrico', OUTRO: 'Outro',
};
// Textos gravados em cad_veic.COMBUSTIVEL (varchar(15)) pelo desktop e pelo SAX Web
const COMBUSTIVEL_GRAVADO = {
	ALCOOL: ['ÁLCOOL', 'ALCOOL'], BI_COMBUSTIVEL: ['BI-COMBUSTÍVEL', 'BI-COMBUSTIVEL'], DIESEL: ['DIESEL'], GASOLINA: ['GASOLINA'],
	GNV: ['GNV', 'GAS NATURAL', 'GÁS NATURAL'], ELETRICO: ['ELÉTRICO', 'ELETRICO'], OUTRO: ['OUTRO'],
};
const ORDENS = { CIDADE: 'Estado, cidade e nome', NOME: 'Nome do cliente', PLACA: 'Placa', CODIGO: 'Código do veículo' };
const ORDEM_SQL = {
	CIDADE: 'C.ESTADO, C.CIDADE, C.NOME, V.PLACA, V.CODIGO', NOME: 'C.NOME, V.PLACA, V.CODIGO', PLACA: 'V.PLACA, V.CODIGO', CODIGO: 'V.CODIGO',
};

/** Filtros da tela normalizados; `decodificar` desfaz os códigos codificados (cliente, vendedor). */
function filtros(q = {}, decodificar = (x) => x) {
	const problemas = [];
	const cod = (v) => inteiro(decodificar(String(v ?? '').trim()));
	const f = {
		texto: texto(q.texto),
		vendedor: cod(q.vendedor),
		cliente: cod(q.cliente),
		atividade: inteiro(q.atividade),
		cliente_de: inteiro(q.cliente_de),
		cliente_ate: inteiro(q.cliente_ate),
		pessoa: opcao(q.pessoa, PESSOAS, 'TODAS', 'Tipo de pessoa inválido', problemas),
		ativo: opcao(q.ativo, ATIVOS, 'TODOS', 'Situação do cliente (ativo) inválida', problemas),
		cidade: texto(q.cidade, 50),
		estado: texto(q.estado, 2).toUpperCase(),
		combustivel: opcao(q.combustivel, COMBUSTIVEIS, 'TODOS', 'Combustível inválido', problemas),
		ordem: opcao(q.ordem, ORDENS, 'CIDADE', 'Ordem inválida', problemas),
	};
	if (f.cliente_de && f.cliente_ate && f.cliente_de > f.cliente_ate) problemas.push('Código inicial do cliente maior que o final');
	conferirProblemas(problemas);
	return f;
}

/** Condições (V = cad_veic, C = cad_clie, MO = cad_mode, MA = cad_marc) e os parâmetros. */
function condicoes(f, pub) {
	const { where, replacements } = condicaoTexto(f.texto, ['V.PLACA', 'MO.DESCRICAO', 'MA.DESCRICAO', 'V.FROTA', 'C.NOME', 'C.APELIDO'], ['V.CODIGO']);
	const w = ['V.CODIGO > 0', ...where];
	const r = { ...replacements };
	const igual = (coluna, campo) => { if (f[campo]) { w.push(`${coluna} = :${campo}`); r[campo] = f[campo]; } };
	igual('C.VENDEDOR', 'vendedor');
	igual('C.CODIGO', 'cliente');
	igual('C.CIDADE', 'cidade');
	igual('C.ESTADO', 'estado');
	if (f.atividade) { w.push(`EXISTS (SELECT 1 FROM ${pub}.cli_ativ CA WHERE CA.CLIENTE = C.CODIGO AND CA.ATIVIDADE = :atividade)`); r.atividade = f.atividade; }
	if (f.cliente_de) { w.push('C.CODIGO >= :cliente_de'); r.cliente_de = f.cliente_de; }
	if (f.cliente_ate) { w.push('C.CODIGO <= :cliente_ate'); r.cliente_ate = f.cliente_ate; }
	if (f.pessoa !== 'TODAS') { w.push('C.FIS_JUR = :fis_jur'); r.fis_jur = f.pessoa === 'FISICA' ? 'F' : 'J'; }
	if (f.ativo !== 'TODOS') { w.push('C.ATIVO = :ativo'); r.ativo = f.ativo; }
	if (f.combustivel !== 'TODOS') { w.push('UPPER(TRIM(V.COMBUSTIVEL)) IN (:combustiveis)'); r.combustiveis = COMBUSTIVEL_GRAVADO[f.combustivel]; }
	return { sql: w.join('\n\t\tAND '), replacements: r };
}

const ordem = (f) => ORDEM_SQL[f.ordem];

module.exports = { PESSOAS, ATIVOS, COMBUSTIVEIS, COMBUSTIVEL_GRAVADO, ORDENS, filtros, condicoes, ordem };
