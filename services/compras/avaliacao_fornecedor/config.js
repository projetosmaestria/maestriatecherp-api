const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametrosWeb = require('../../../utils/parametros_web');
const { ASSUNTOS } = require('../../../utils/parametros_catalogo');

/*
 * Configuração da avaliação de fornecedores: parâmetros do sistema (principal.parametros_web, assunto
 * "Compras: avaliação de fornecedores" do catálogo) e a parametrização (categorias, grupos, faixas e documentos).
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const consultar = (sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const n = (v) => Number(v) || 0;
const sim = (v) => String(v || '').toUpperCase() === 'S';
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};

/** Parâmetros do sistema já interpretados. */
async function parametros() {
	const v = await parametrosWeb.ler(ASSUNTOS.avaliacao_fornecedores.sistema);
	return {
		ativa: sim(v.avaliacao_fornecedor_ativa),
		inicio: dataIso(v.avaliacao_fornecedor_inicio),
		janela: Math.min(36, Math.max(3, n(v.avaliacao_fornecedor_janela_meses) || 12)),
		pesoRecentes: Math.min(5, Math.max(1, n(v.avaliacao_fornecedor_peso_recentes) || 2)),
		minimo: Math.min(100, Math.max(1, n(v.avaliacao_fornecedor_minimo) || 5)),
		previsaoObrigatoria: sim(v.compra_previsao_entrega_obrigatoria),
		tolerancia: Math.min(30, Math.max(0, n(v.compra_tolerancia_atraso_dias))),
		notaAtendimentoObrigatoria: sim(v.avaliacao_nota_atendimento_obrigatoria),
		notaConformidadeObrigatoria: sim(v.avaliacao_nota_conformidade_obrigatoria),
		bloquearC: sim(v.avaliacao_bloquear_classe_c),
		bloquearD: sim(v.avaliacao_bloquear_classe_d),
		pesoPrecoCotacao: Math.min(100, Math.max(0, v.avaliacao_peso_preco_cotacao === null || v.avaliacao_peso_preco_cotacao === undefined ? 60 : n(v.avaliacao_peso_preco_cotacao))),
	};
}

/** Categorias, grupos ligados, faixas por indicador e documentos. */
async function parametrizacao(transaction = null) {
	const [categorias, grupos, faixas, documentos, docCategorias] = await Promise.all([
		consultar(`SELECT ID id, NOME nome, PESO_QUALIDADE qualidade, PESO_PRAZO prazo, PESO_PRECO preco, PESO_ATENDIMENTO atendimento,
			PESO_CONFORMIDADE conformidade, PERMITE_SEM_HOMOLOGACAO permite_sem_homologacao, PADRAO padrao, ATIVO ativo, ORDEM ordem
			FROM ${PRI()}.fornecedor_avaliacao_categoria ORDER BY ORDEM, NOME`, {}, transaction),
		consultar(`SELECT CATEGORIA_ID categoria_id, TIPO tipo, GRUPO grupo FROM ${PRI()}.fornecedor_avaliacao_categoria_grupo`, {}, transaction),
		consultar(`SELECT ID id, INDICADOR indicador, LIMITE limite, NOTA nota, ROTULO rotulo FROM ${PRI()}.fornecedor_avaliacao_faixa ORDER BY INDICADOR, LIMITE DESC`, {}, transaction),
		consultar(`SELECT ID id, NOME nome, EXIGE_VALIDADE exige_validade, DIAS_AVISO dias_aviso, ATIVO ativo, ORDEM ordem
			FROM ${PRI()}.fornecedor_avaliacao_documento ORDER BY ORDEM, NOME`, {}, transaction),
		consultar(`SELECT DOCUMENTO_ID documento_id, CATEGORIA_ID categoria_id FROM ${PRI()}.fornecedor_avaliacao_documento_categoria`, {}, transaction),
	]);
	const porIndicador = {};
	for (const f of faixas) {
		(porIndicador[f.indicador] = porIndicador[f.indicador] || []).push({ id: f.id, limite: Number(f.limite), nota: Number(f.nota), rotulo: f.rotulo || '' });
	}
	return {
		categorias: categorias.map((c) => ({
			...c, id: Number(c.id), ordem: Number(c.ordem),
			pesos: { qualidade: Number(c.qualidade), prazo: Number(c.prazo), preco: Number(c.preco), atendimento: Number(c.atendimento), conformidade: Number(c.conformidade) },
			grupos_produto: grupos.filter((g) => Number(g.categoria_id) === Number(c.id) && g.tipo === 'P').map((g) => Number(g.grupo)),
			grupos_servico: grupos.filter((g) => Number(g.categoria_id) === Number(c.id) && g.tipo === 'S').map((g) => Number(g.grupo)),
			documentos: docCategorias.filter((d) => Number(d.categoria_id) === Number(c.id)).map((d) => Number(d.documento_id)),
		})),
		faixas: porIndicador,
		documentos: documentos.map((d) => ({ ...d, id: Number(d.id), dias_aviso: Number(d.dias_aviso), ordem: Number(d.ordem) })),
	};
}

/** Mapa (tipo:grupo) → categoria e a categoria padrão. */
function mapaCategorias(param) {
	const mapa = new Map();
	let padrao = 0;
	for (const c of param.categorias.filter((x) => x.ativo !== 'N')) {
		c.grupos_produto.forEach((g) => mapa.set(`P:${g}`, c.id));
		c.grupos_servico.forEach((g) => mapa.set(`S:${g}`, c.id));
		if (c.padrao === 'S') padrao = c.id;
	}
	return { categoriaDe: (tipo, grupo) => mapa.get(`${tipo}:${Number(grupo) || 0}`) || padrao, padrao };
}

module.exports = { parametros, parametrizacao, mapaCategorias, dataIso };
