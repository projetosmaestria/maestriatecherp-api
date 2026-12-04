const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const lotes = require('../../services/estoque/lotes');
const lotesConsultas = require('../../services/estoque/lotes_consultas');

/*
 * "Controla lote/série" e "Prazo de validade do lote" no cadastro de produtos, como o desktop (CadProdutos.pas):
 *   - a marca só muda com o estoque do produto (soma dos setores) não maior que zero e fora da grade
 *     (10476-10493: o combo fica desabilitado, "Não é possível alterar esta opção com estoque maior que 0");
 *   - desligar exige que não haja lote/série identificado (4999-5013) e apaga o lote vazio (5824-5860);
 *   - ligar num produto já gravado cria o lote vazio e liga a ele balanços, pedidos e movimentos (6619-6716);
 *     o produto novo não ganha lote vazio (Tag = -1, 4614-4617);
 *   - o prazo de validade (PRAZO_DIAS_LOTE_MONT, usado pelo lote de montagem para calcular a validade) só é editável com
 *     o controle ligado (9970-9974) e é obrigatório com parametros.CONTR_LOTE_SERIE = 'L' e
 *     EXIGIR_PRAZO_VALIDADE_LOTE_MONT = 'S', quando a marca está editável (4969-4980).
 * A gravação nas tabelas de lote é feita por services/estoque/lotes.js (ligarControleCadastro/desligarControleCadastro).
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const numero = (v) => Number(v) || 0;
const qtd = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const PRAZO_MAX = 99999;

/** Estoque total (todos os setores, independente da filial do usuário: é uma regra do cadastro) e lotes do produto. */
async function situacao(codigo, transaction) {
	if (!codigo) return { estoque: 0, identificados: 0, total: 0, grade: 0 };
	const [l] = await consultar(`SELECT
			(SELECT COALESCE(SUM(ESTOQUE), 0) FROM ${PRI()}.prod_setor WHERE PRODUTO = :codigo) estoque,
			(SELECT COUNT(*) FROM ${PUB()}.lotes_series WHERE PRODUTO = :codigo AND (LOTE <> '' OR SERIE <> '')) identificados,
			(SELECT COUNT(*) FROM ${PUB()}.lotes_series WHERE PRODUTO = :codigo) total,
			(SELECT GRADE FROM ${PUB()}.cad_prod WHERE CODIGO = :codigo) grade`, { codigo }, transaction);
	return { estoque: numero(l && l.estoque), identificados: numero(l && l.identificados), total: numero(l && l.total), grade: numero(l && l.grade) };
}

/** Por que a marca não pode mudar ('' quando pode). */
function bloqueio(sit) {
	if (sit.grade > 0) return 'Produto de grade: o controle de lote/série não é alterado no cadastro do produto (como no MaestriaTech desktop).';
	if (sit.estoque > 0) return `Não é possível alterar o controle de lote/série com estoque maior que zero (o produto tem ${qtd(sit.estoque)} em estoque).`;
	return '';
}

/**
 * Confere a marca e o prazo (sem banco). antes: produto gravado (null no novo); dados: o que vai ser gravado;
 * sit: situacao(); cfg: { tipo: L|S|A, exigirValidade }. Acrescenta os problemas na lista.
 */
function conferir({ antes, dados, sit, cfg }, problemas) {
	const mudou = !!antes && (antes.contr_lote_serie || 'N') !== dados.contr_lote_serie;
	const motivo = antes ? bloqueio(sit) : '';
	if (mudou) {
		if (motivo) problemas.push(motivo);
		else if (dados.contr_lote_serie === 'N' && sit.identificados > 0) {
			problemas.push(`Não é possível alterar o controle de lote/série de um produto que já possua lançamentos (${sit.identificados} lote(s)/série(s) cadastrado(s); consulte em Compras > Estoque > Lotes e séries)`);
		}
	}
	const prazo = numero(dados.prazo_dias_lote_mont);
	if (prazo > PRAZO_MAX) problemas.push(`Prazo de validade do lote: até ${PRAZO_MAX.toLocaleString('pt-BR')} dias`);
	if (dados.contr_lote_serie === 'S' && cfg.tipo === 'L' && cfg.exigirValidade && !prazo && !motivo) {
		problemas.push('Informe o prazo de validade do lote (Parâmetros > Parâmetros do sistema > Exigir prazo de validade do lote)');
	}
	return { mudou, ligou: mudou && dados.contr_lote_serie === 'S', desligou: mudou && dados.contr_lote_serie === 'N' };
}

/** Confere antes de gravar: devolve { ligou, desligou } (o chamador aplica na transação com aplicar()). */
async function preparar({ antes, dados }, problemas) {
	const [sit, cfg] = await Promise.all([situacao(antes ? antes.codigo : 0), lotesConsultas.configuracao()]);
	return conferir({ antes, dados, sit, cfg }, problemas);
}

/** Dentro da transação da gravação: cria ou apaga os lotes como o desktop. Devolve o que foi feito (para o log). */
async function aplicar({ codigo, mudanca, transaction }) {
	if (mudanca.ligou) return { ligou: await lotes.ligarControleCadastro({ produto: codigo, transaction }) };
	if (mudanca.desligou) return { desligou: await lotes.desligarControleCadastro({ produto: codigo, transaction }) };
	return null;
}

/** Exclusão do produto (já sem lote identificado nem movimento): apaga o lote vazio que tenha sobrado. */
async function apagarNaExclusao(codigo, transaction) {
	const [l] = await consultar(`SELECT COUNT(*) qtd FROM ${PUB()}.lotes_series WHERE PRODUTO = :codigo`, { codigo }, transaction);
	if (numero(l && l.qtd)) await lotes.desligarControleCadastro({ produto: codigo, transaction });
}

/**
 * Resumo para a tela: tipo do controle, se a marca pode mudar (e por quê) e os lotes com saldo (dos setores das
 * empresas liberadas ao usuário), na ordem de vencimento.
 */
async function resumo(req, codigo, { limite = 8 } = {}) {
	const [sit, cfg] = await Promise.all([situacao(codigo), lotesConsultas.configuracao()]);
	const motivo = codigo ? bloqueio(sit) : '';
	const r = { tipo_controle: cfg.tipo, exigir_validade: cfg.exigirValidade, pode_alterar: !motivo, motivo, identificados: sit.identificados, lotes: [], lotes_com_saldo: 0, saldo_lotes: 0 };
	if (!codigo || !sit.total) return r;
	const s = await lotesConsultas.saldos(req, { produto: codigo, somenteComSaldo: true });
	r.lotes_com_saldo = s.lotes.length;
	r.saldo_lotes = s.lotes.reduce((t, l) => t + numero(l.saldo), 0);
	r.lotes = s.lotes.slice(0, limite).map((l) => ({ id: l.id, lote: l.lote, serie: l.serie, validade: l.validade, vencido: l.vencido, dias_para_vencer: l.dias_para_vencer, saldo: l.saldo }));
	return r;
}

module.exports = { situacao, bloqueio, conferir, preparar, aplicar, apagarNaExclusao, resumo, PRAZO_MAX };
