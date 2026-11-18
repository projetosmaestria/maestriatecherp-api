const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const config = require('./config');
const regras = require('./regras');
const homologacao = require('./homologacao');

/*
 * Avaliação de fornecedores, etapa 4: o selo (classe e IQF do mês mais recente calculado) nas telas de compra, a nota
 * ponderada da cotação (decisão 12) e as regras de compra (decisões 9 e 11):
 *   - categoria que não aceita fornecedor sem homologação: só fornecedor homologado (H) vira pedido;
 *   - classe D com o parâmetro "Bloquear compra de fornecedor classe D": só com justificativa e a permissão 1029.05;
 *   - classe C com o parâmetro "Exigir aprovação para comprar de fornecedor classe C": só quem tem a permissão 1029.06.
 * Com a avaliação desligada nada aparece e nada é bloqueado.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const ROTULOS = { A: 'Preferencial', B: 'Aprovado', C: 'Aprovado com restrição', D: 'Bloqueado ou em reavaliação', O: 'Em observação' };

/** Selo de cada fornecedor (Map código → { classe, rotulo, iqf, periodo, eliminatorio, homologacao }). */
async function dosFornecedores(codigos, transaction = null) {
	const lista = [...new Set((codigos || []).map(Number).filter((x) => x > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const linhas = await consultar(`SELECT p.FORNECEDOR fornecedor, p.PERIODO periodo, p.IQF iqf, p.CLASSE classe, p.SITUACAO situacao, p.ELIMINATORIO eliminatorio,
			p.RECEBIMENTOS recebimentos
		FROM ${PRI()}.fornecedor_avaliacao_periodo p
		JOIN (SELECT FORNECEDOR, MAX(PERIODO) PERIODO FROM ${PRI()}.fornecedor_avaliacao_periodo WHERE CATEGORIA_ID = 0 AND FORNECEDOR IN (:lista) GROUP BY FORNECEDOR) u
		  ON u.FORNECEDOR = p.FORNECEDOR AND u.PERIODO = p.PERIODO
		WHERE p.CATEGORIA_ID = 0`, { lista }, transaction).catch(() => []);
	const homolog = await consultar(`SELECT FORNECEDOR fornecedor, SITUACAO situacao FROM ${PRI()}.fornecedor_homologacao WHERE FORNECEDOR IN (:lista)`, { lista }, transaction).catch(() => []);
	const hMapa = new Map(homolog.map((h) => [Number(h.fornecedor), h.situacao]));
	for (const c of lista) {
		const l = linhas.find((x) => Number(x.fornecedor) === c);
		const classe = l ? (l.classe || (l.situacao === 'O' ? 'O' : '')) : '';
		const h = hMapa.get(c) || '';
		mapa.set(c, {
			classe, rotulo: ROTULOS[classe] || 'Sem avaliação', iqf: l && l.iqf !== null ? Number(l.iqf) : null,
			recebimentos: l ? Number(l.recebimentos) : 0, periodo: l ? l.periodo : null, eliminatorio: l ? l.eliminatorio || '' : '',
			homologacao: h, homologacao_rotulo: homologacao.SITUACOES[h] || 'Sem homologação',
		});
	}
	return mapa;
}

/**
 * Notas ponderadas da cotação: para cada item do mapa comparativo (produto ou serviço), o menor custo líquido (com
 * desconto e IPI, o mesmo do mapa) vale 100 e a nota de cada oferta = peso do preço × nota do preço + o restante × IQF
 * do fornecedor. Sem IQF ou em observação, vale o IQF neutro (o mínimo da classe B), para não ficar acima de um
 * fornecedor bem avaliado só pelo preço (iqf_neutro: true na conta). itens: mapa.itens ({ tipo, produto | servico,
 * ofertas: { <fornecedor>: { cotado, indisponivel, custo } } }). Devolve a lista com a conta de cada nota.
 */
function notasCotacao(itens, selos, pesoPreco, iqfNeutro = null) {
	const lista = [];
	for (const item of itens || []) {
		const tipo = item.tipo === 'S' ? 'S' : 'P';
		// Item sem cadastro da cotação (chave 'N:<id>'): o código é o ID do item, identificado por sem_cadastro
		const semCadastro = Number(item.sem_cadastro) > 0 ? Number(item.sem_cadastro) : undefined;
		const codigo = semCadastro || Number(tipo === 'S' ? item.servico : item.produto);
		const ofertas = Object.entries(item.ofertas || {})
			.filter(([, o]) => o && o.cotado && !o.indisponivel && Number(o.custo) > 0)
			.map(([f, o]) => ({ fornecedor: Number(f), custo: Number(o.custo) }));
		if (!ofertas.length) continue;
		const menor = Math.min(...ofertas.map((o) => o.custo));
		const notas = ofertas.map((o) => {
			const s = selos.get(o.fornecedor) || {};
			const avaliado = s.classe && s.classe !== 'O' && s.iqf !== null && s.iqf !== undefined;
			const neutro = !avaliado && iqfNeutro !== null && iqfNeutro !== undefined;
			const iqf = avaliado ? s.iqf : (neutro ? iqfNeutro : null);
			return { tipo, codigo, ...(semCadastro ? { sem_cadastro: semCadastro, chave: item.chave } : {}), fornecedor: o.fornecedor, custo: o.custo, menor_preco: menor, classe: s.classe || '', iqf_neutro: neutro, ...regras.notaCotacao({ preco: o.custo, menorPreco: menor, iqf, pesoPreco }) };
		});
		const melhor = Math.max(...notas.map((x) => (x.nota === null ? -1 : x.nota)));
		notas.forEach((x) => lista.push({ ...x, melhor: x.nota !== null && x.nota === melhor }));
	}
	return lista;
}

/** Selos só com a avaliação ligada (null desligada): para mostrar a classe em outras telas, como Fornecedores. */
async function selosSeAtiva(codigos, transaction = null) {
	const par = await config.parametros().catch(() => null);
	if (!par || !par.ativa) return null;
	return dosFornecedores(codigos, transaction).catch(() => new Map());
}

/** IQF neutro: o limite mínimo da classe B na parametrização (sem a faixa B, null e vale só o preço). */
function iqfNeutroDe(param) {
	const b = (((param || {}).faixas || {}).classe || []).find((f) => String(f.rotulo || '').toUpperCase() === 'B');
	return b ? Number(b.limite) : null;
}

/** Bloco "avaliacao" da cotação: selo de cada fornecedor e as notas ponderadas. */
async function paraCotacao(cotacao, transaction = null) {
	const par = await config.parametros().catch(() => null);
	if (!par || !par.ativa) return { ativa: false };
	const selos = await dosFornecedores((cotacao.fornecedores || []).map((f) => f.fornecedor), transaction);
	const iqfNeutro = iqfNeutroDe(await config.parametrizacao(transaction).catch(() => null));
	return {
		ativa: true, peso_preco: par.pesoPrecoCotacao, peso_iqf: 100 - par.pesoPrecoCotacao, iqf_neutro: iqfNeutro,
		fornecedores: Object.fromEntries([...selos].map(([k, v]) => [k, v])),
		notas: notasCotacao((cotacao.mapa && cotacao.mapa.itens) || [], selos, par.pesoPrecoCotacao, iqfNeutro),
	};
}

/** Categorias de compra dos itens do orçamento (pelo grupo do produto/serviço). */
async function categoriasDoOrcamento(codigo, param, transaction = null) {
	const mapa = config.mapaCategorias(param);
	const [p, s] = await Promise.all([
		consultar(`SELECT DISTINCT cp.GRUPO grupo FROM ${PRI()}.pro_comp po LEFT JOIN ${PUB()}.cad_prod cp ON cp.CODIGO = po.PRODUTO
			WHERE po.ORDEM = :codigo AND po.APROVADO <> 'R'`, { codigo }, transaction),
		consultar(`SELECT DISTINCT cs.GRUPO grupo FROM ${PRI()}.ser_comp so LEFT JOIN ${PUB()}.cad_serv cs ON cs.CODIGO = so.SERVICO
			WHERE so.ORDEM = :codigo AND so.APROVADO <> 'R'`, { codigo }, transaction).catch(() => []),
	]);
	return [...new Set([...p.map((x) => mapa.categoriaDe('P', x.grupo)), ...s.map((x) => mapa.categoriaDe('S', x.grupo))].filter((x) => x > 0))];
}

/**
 * Regras da compra para o orçamento virar pedido. Devolve { ativa, selo, problemas: [{ codigo, mensagem, permissao,
 * exige_justificativa }] } — vazio quando pode seguir. podeD / podeC: o usuário tem 1029.05 / 1029.06.
 */
async function regrasDaCompra({ orcamento, fornecedor, podeD = false, podeC = false, justificativa = '' }, transaction = null) {
	const par = await config.parametros().catch(() => null);
	if (!par || !par.ativa) return { ativa: false, problemas: [] };
	const param = await config.parametrizacao(transaction);
	const selo = (await dosFornecedores([fornecedor], transaction)).get(Number(fornecedor)) || {};
	const problemas = [];
	const cats = await categoriasDoOrcamento(orcamento, param, transaction);
	const restritas = param.categorias.filter((c) => cats.includes(Number(c.id)) && c.permite_sem_homologacao === 'N');
	if (restritas.length && selo.homologacao !== 'H') {
		problemas.push({
			codigo: 'homologacao',
			mensagem: `O fornecedor não está homologado (${selo.homologacao_rotulo.toLowerCase()}) e o orçamento tem itens de ${restritas.map((c) => c.nome).join(', ')}, categoria que só aceita fornecedor homologado. Homologue o fornecedor em Compras > Avaliação de fornecedores > prévia > Homologação.`,
		});
	}
	if (selo.classe === 'D' && par.bloquearD) {
		if (!podeD) problemas.push({ codigo: 'classe_d', permissao: '1029.05', mensagem: `O fornecedor está na classe D (${selo.eliminatorio || `IQF ${selo.iqf}`}): a compra é bloqueada pelo parâmetro "Bloquear compra de fornecedor classe D".` });
		else if (String(justificativa || '').trim().length < 10) problemas.push({ codigo: 'classe_d', exige_justificativa: true, mensagem: 'O fornecedor está na classe D: ao finalizar, informe por que a compra precisa ser feita com ele (pelo menos 10 caracteres).' });
	}
	if (selo.classe === 'C' && par.bloquearC && !podeC) {
		problemas.push({ codigo: 'classe_c', permissao: '1029.06', mensagem: `O fornecedor está na classe C (IQF ${selo.iqf}): a compra precisa da aprovação de quem tem a permissão "Aprovar compra de fornecedor classe C".` });
	}
	return { ativa: true, selo, problemas };
}

module.exports = { ROTULOS, dosFornecedores, selosSeAtiva, notasCotacao, iqfNeutroDe, paraCotacao, categoriasDoOrcamento, regrasDaCompra };
