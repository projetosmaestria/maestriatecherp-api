const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const tempo = require('../../services/compras/tempo_compra');

/*
 * Data prevista das solicitações de compra (decisões de 22/12/2026, regras em services/compras/tempo_compra.js): lê os dias
 * para compra do produto, do grupo e do parâmetro da empresa e devolve a previsão. Usado pelo cadastro de solicitações
 * (web e aplicativo), pela Necessidade de compra e pelas solicitações automáticas da integração Mercos.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const unicos = (lista) => [...new Set((lista || []).map(inteiro).filter(Boolean))];
const LIMITE = 500;

/** Dias padrão da empresa (Empresas > Parâmetros da empresa > Solicitações de compra) ou null. */
async function diasDaEmpresa(filial, transaction) {
	if (!inteiro(filial)) return null;
	const [l] = await consultar(`SELECT solicitacao_tempo_compra_dias d FROM ${P()}_principal.empresa_parametros WHERE empresa_id = :filial`, { filial: inteiro(filial) }, transaction);
	return tempo.dias(l && l.d);
}

/**
 * Previsões a partir de `hoje` (AAAA-MM-DD): { produto(codigo), grupo(codigo) }, cada uma como tempo.prever(). grupo(0) e
 * produto sem grupo caem no parâmetro da empresa.
 */
async function previsoes({ filial, produtos = [], grupos = [], hoje, transaction }) {
	const p = unicos(produtos);
	const g = unicos(grupos);
	const [parametro, linhasP, linhasG] = await Promise.all([
		diasDaEmpresa(filial, transaction),
		p.length ? consultar(`SELECT p.CODIGO codigo, p.TEMPO_COMPRA_DIAS produto, g.TEMPO_COMPRA_DIAS grupo, TRIM(g.NOME) grupo_nome
			FROM ${P()}_publico.cad_prod p LEFT JOIN ${P()}_publico.cad_pgru g ON g.CODIGO = p.GRUPO AND p.GRUPO > 0 WHERE p.CODIGO IN (:p)`, { p }, transaction) : [],
		g.length ? consultar(`SELECT CODIGO codigo, TEMPO_COMPRA_DIAS grupo, TRIM(NOME) grupo_nome FROM ${P()}_publico.cad_pgru WHERE CODIGO IN (:g)`, { g }, transaction) : [],
	]);
	const mapa = (linhas) => new Map(linhas.map((l) => [Number(l.codigo), l]));
	const mp = mapa(linhasP);
	const mg = mapa(linhasG);
	return {
		produto: (codigo) => tempo.prever({ ...(mp.get(inteiro(codigo)) || {}), parametro }, hoje),
		grupo: (codigo) => tempo.prever({ ...(mg.get(inteiro(codigo)) || {}), parametro }, hoje),
	};
}

/**
 * GET /solicitacoes_compra/previsao?filial=1&produtos=10,11&grupos=0,3 — data prevista por produto do cadastro e por grupo
 * (produto sem cadastro; 0 = sem grupo): { hoje, produtos: { 10: { dias, origem, texto, data } }, grupos: { ... } }.
 */
async function previsao(req, res) {
	const c = require('./solicitacao_compra');
	try {
		if (!(await c.exigirAlguma(req, res, ['consultar', 'novo'], 'incluir ou consultar solicitações de compra'))) return;
		const lista = (v) => [...new Set(String(v ?? '').split(',').filter((x) => /^\d+$/.test(x.trim())).map(Number))].slice(0, LIMITE);
		const produtos = lista(req.query.produtos).filter(Boolean);
		const grupos = lista(req.query.grupos);
		const filial = inteiro(req.query.filial);
		const hoje = c.hoje();
		// Parâmetro só de empresa liberada ao usuário
		const prever = await previsoes({ filial: filial && await filiais.liberada(req, filial) ? filial : 0, produtos, grupos, hoje });
		res.json({
			hoje,
			produtos: Object.fromEntries(produtos.map((x) => [x, prever.produto(x)])),
			grupos: Object.fromEntries(grupos.map((x) => [x, prever.grupo(x)])),
		});
	} catch (erro) {
		console.error('Erro ao calcular a data prevista da solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao calcular a data prevista da compra.' });
	}
}

module.exports = { previsao, previsoes };
