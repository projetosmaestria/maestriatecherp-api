const b = require('../../financeiro/baixa/banco');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const tetoGastos = require('../../financeiro/teto_gastos');
const contaCorrenteVendedor = require('../../vendas/conta_corrente_vendedor/faturamento');
const cadastros = require('../../compras/conemb/consulta');
const { competencia, inteiro } = require('../../compras/conemb/regras');
const consulta = require('../../fiscal/dfe/consulta');
const conferenciaXml = require('../xml_nota/conferencia');
const documentos = require('../../../utils/documentos');
const { hojeLocal, dataIso } = require('../../financeiro/nota_nucleo');
const { xmlDoDocumento, SEM_XML } = require('./xml');
const regras = require('./regras');
const vinculo = require('./vinculo');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Lançamento do CT-e recebido como nota de frete (transação tipo H de entrada, série de terceiros modelo 57), como o
 * "Faturar" da consulta de manifestos de CT-e do desktop: cad_nf, mvto_cte, um título do valor a receber e a referência
 * às NF-e transportadas que já estão no SAX. Os dados (transação, série, plano, vencimento...) valem para todos os
 * documentos escolhidos; cada CT-e é gravado na própria transação do banco, e o que tem problema não impede os outros.
 *
 * Os CT-e vêm de Documentos fiscais recebidos (nfe_destinadas) ou de outra fonte: conferir e lancar aceitam a função que
 * lê os pedidos, documentos(req, corpo), usada pelos Conhecimentos de Transporte Qive. O documento de fora traz
 * externo: true, o xml e, quando não pode ser lançado, o motivo; o id dele é a chave.
 */

const { ErroLancamento } = regras;
const LIMITE = 50;
const n = (v) => Number(v) || 0;
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const NUMEROS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Transações de frete da empresa com as séries de terceiros modelo 57 e os CFOPs dela. */
async function transacoes(empresa, t = null) {
	const linhas = await b.consultar(`SELECT * FROM ${b.PRI()}.transacoes T
		WHERE T.FILIAL = :empresa AND T.ENT_SAI = 'E' AND T.TIPO = 'H' AND IFNULL(T.ATIVA, 'S') <> 'N' ORDER BY T.NOME`, { empresa }, t);
	const daLinha = (l, prefixo, casas) => NUMEROS.map((i) => n(l[`${prefixo}${String(i).padStart(casas, '0')}`])).filter((x) => x > 0);
	const ids = [...new Set(linhas.flatMap((l) => daLinha(l, 'SERIE', 1)))];
	const cfops = [...new Set(linhas.flatMap((l) => daLinha(l, 'CFOP', 2)))];
	const [series, listaCfop] = await Promise.all([
		ids.length ? b.consultar(`SELECT CODIGO codigo, NOME nome, SERIE serie FROM ${b.PRI()}.series WHERE CODIGO IN (:ids) AND TRIM(MODELO) = '57' AND ORIGEM = 'T' ORDER BY NOME`, { ids }, t) : [],
		cfops.length ? b.consultar(`SELECT CODIGO codigo, CFOP cfop, DESCRICAO descricao FROM ${b.PUB()}.regras_cfop WHERE CODIGO IN (:cfops)`, { cfops }, t) : [],
	]);
	return linhas.map((l) => ({
		codigo: n(l.CODIGO), nome: `${l.CODIGO} - ${txt(l.NOME)}`, tipo: 'H', gera_financeiro: l.GERA_FINANCEIRO === 'S', credita_icms: l.CREDITAR_TRIBUTO === 'S', plano: n(l.CENTRO_CUSTO),
		series: series.filter((s) => daLinha(l, 'SERIE', 1).includes(n(s.codigo))).map((s) => ({ codigo: n(s.codigo), nome: txt(s.nome), serie: txt(s.serie) })),
		cfops: listaCfop.filter((c) => daLinha(l, 'CFOP', 2).includes(n(c.codigo))).map((c) => ({ cfop: regras.digitos(c.cfop).slice(-3), descricao: txt(c.descricao) })),
	}));
}

/** CFOP padrão de entrada de CT-e da empresa (param_cte, o "CFOP padrão" da janela do desktop): três dígitos ou ''. */
async function cfopPadrao(empresa) {
	const [p] = await b.consultar(`SELECT CFOP_CTE_PADRAO_ENTRADA c FROM ${b.PRI()}.param_cte WHERE FILIAL = :empresa LIMIT 1`, { empresa }).catch(() => []);
	const c = regras.digitos(p && p.c);
	return c.length >= 3 ? c.slice(-3) : '';
}

/** Listas da janela "Lançar o frete". */
async function opcoes(empresa) {
	const [lista, planos, centros, tipos, padrao] = await Promise.all([transacoes(empresa), cadastros.planos(), cadastros.centrosCusto(), cadastros.tiposPagamento(), cfopPadrao(empresa)]);
	return { transacoes: lista, planos, centros_custo: centros, tipos_pagamento: tipos, cfop_padrao: padrao, hoje: hojeLocal().data };
}

const dadosDoCorpo = (d = {}) => ({
	transacao: inteiro(d.transacao), serie: inteiro(d.serie), cfop: regras.digitos(d.cfop).slice(-3), plano: inteiro(d.plano), centro_custo: inteiro(d.centro_custo),
	tipo_pagamento: inteiro(d.tipo_pagamento), entrada: dataIso(d.entrada) || '', vencimento: dataIso(d.vencimento) || '',
});

/** Problemas dos dados comuns a todos os CT-e. Pura. */
function conferirDados(dados, { transacao, serie, plano, centro, tipo, hoje }) {
	const erros = [];
	if (!transacao) erros.push('Escolha a transação de entrada de conhecimento de transporte (tipo H) da empresa.');
	if (!serie) erros.push('Escolha a série de terceiros, modelo 57, da transação.');
	if (!dados.entrada) erros.push('Informe a data de entrada.');
	else if (dados.entrada > hoje) erros.push('A data de entrada não pode ser maior que a data de hoje.');
	if (dados.plano && !plano) erros.push('O plano financeiro não foi encontrado, é sintético ou está inativo.');
	if (dados.centro_custo && !centro) erros.push('O centro de custo não foi encontrado ou está inativo.');
	if (transacao && transacao.gera_financeiro) {
		if (!dados.plano) erros.push('Escolha o plano financeiro: a transação gera contas a pagar.');
		if (!tipo) erros.push('Escolha o tipo de pagamento: a transação gera contas a pagar.');
		if (!dados.vencimento) erros.push('Informe o vencimento do frete.');
		else if (dados.vencimento < hoje) erros.push('O vencimento do frete não pode ser anterior a hoje.');
	}
	return erros;
}

async function clientePeloDocumento(doc) {
	if (!documentos.valido(doc)) return null;
	const [c] = await b.consultar(`SELECT CODIGO codigo FROM ${b.PUB()}.cad_clie
		WHERE CPF IN (:formas) ORDER BY IFNULL(ATIVO, 'S') = 'N', CODIGO LIMIT 1`, { formas: [doc, documentos.formatar(doc)] });
	return c ? { codigo: n(c.codigo) } : null;
}

/** Documentos pedidos: CT-e de uma empresa só. */
async function lerPedidos(req, corpo) {
	const pedidos = [...new Set((Array.isArray(corpo.ids) ? corpo.ids : []).map(Number).filter((x) => x > 0))];
	if (!pedidos.length) throw new ErroLancamento(422, 'Selecione os CT-e que serão lançados.');
	if (pedidos.length > LIMITE) throw new ErroLancamento(422, `Lance até ${LIMITE} CT-e por vez.`);
	const docs = await consulta.lerDocumentos(req, pedidos);
	if (docs.length < pedidos.length) throw new ErroLancamento(404, 'Um dos documentos não foi encontrado (ou é de uma empresa que não está liberada para você).');
	if (docs.some((d) => d.tipo !== 'CTE')) throw new ErroLancamento(422, 'Selecione só CT-e: a NF-e é lançada pela nota de entrada, uma por vez.');
	if (new Set(docs.map((d) => d.empresa)).size > 1) throw new ErroLancamento(422, 'Selecione CT-e de uma empresa só por vez.');
	return docs;
}

/** Lê e confere um CT-e. { c, emitente, remetente, destinatario, cfop, erros, avisos, confirmar, lancada }. */
async function conferirDocumento(d, { transacao, cfop, cnpjEmpresa }) {
	const nada = { c: null, erros: [], avisos: [], confirmar: '', lancada: d.nota_lancada || null };
	if (d.nota_lancada) return { ...nada, erros: [`Já lançado na nota de código ${d.nota_lancada}.`] };
	const motivo = d.motivo || regras.motivoParaNaoLancar(d);
	if (motivo) return { ...nada, erros: [motivo] };
	const xml = d.externo ? d.xml : await xmlDoDocumento(d);
	if (!xml) return { ...nada, erros: [SEM_XML.CTE] };
	let c;
	try { c = regras.lerCte(xml); } catch (e) {
		if (!(e instanceof ErroLancamento)) throw e;
		return { ...nada, erros: [e.message] };
	}
	if (c.chave !== d.chave) return { ...nada, erros: ['O XML gravado é de outro CT-e.'] };
	const existente = await conferenciaXml.notaComAChave(c.chave, d.empresa);
	if (existente) return { ...nada, c, lancada: n(existente.CODIGO), erros: [`Já lançado na nota nº ${existente.NUMERO_NF} (código ${existente.CODIGO}).`] };

	const [[emitente], [remetente], destinatario] = await Promise.all([
		conferenciaXml.fornecedoresDoDocumento(c.emitente && c.emitente.documento), conferenciaXml.fornecedoresDoDocumento(c.remetente && c.remetente.documento),
		clientePeloDocumento(c.destinatario && c.destinatario.documento),
	]);
	const relacao = transacao ? await conferenciaXml.relacaoCfop({ codigo: transacao.codigo, tipo: 'H' }, d.empresa, [n(c.cfop.slice(-3))].filter(Boolean)) : new Map();
	const cfopEntrada = regras.cfopDoFrete(c.cfop, relacao, cfop);
	const r = regras.conferirCte(c, { emitente, remetente, destinatario, cnpjEmpresa, cfop: cfopEntrada });
	return { c, emitente, remetente, destinatario, cfop: cfopEntrada, lancada: null, ...r };
}

const cnpjDaEmpresa = async (empresa) => {
	const [e] = await b.consultar(`SELECT CNPJ FROM ${b.PRI()}.empresas WHERE FILIAL = :empresa`, { empresa });
	return regras.digitos(e && e.CNPJ);
};

/** Conferência antes de gravar (só leitura): opções da janela e, de cada CT-e, o que será lançado e o que falta. */
async function conferir(req, corpo = {}, documentosPedidos = lerPedidos) {
	const docs = await documentosPedidos(req, corpo);
	const empresa = docs[0].empresa;
	const op = await opcoes(empresa);
	const dados = dadosDoCorpo(corpo.dados);
	const transacao = op.transacoes.find((t) => t.codigo === dados.transacao) || (op.transacoes.length === 1 ? op.transacoes[0] : null);
	const cnpjEmpresa = await cnpjDaEmpresa(empresa);
	const lista = [];
	for (const d of docs) {
		const r = await conferirDocumento(d, { transacao, cfop: dados.cfop || op.cfop_padrao, cnpjEmpresa });
		lista.push({
			id: d.id, numero: d.numero, emitente: d.emitente, emitente_doc: d.emitente_doc, emissao: d.emissao, valor: r.c ? regras.valorFrete(r.c) : d.valor,
			trajeto: r.c ? `${r.c.origem} → ${r.c.destino}` : '', cfop: r.cfop || '', icms: r.c && transacao && transacao.credita_icms ? r.c.icms.valor : 0,
			fornecedor: r.emitente ? { codigo: r.emitente.codigo, nome: r.emitente.nome } : null, nota: r.lancada, erros: r.erros, avisos: r.avisos, confirmar: r.confirmar,
		});
	}
	return { empresa, empresa_nome: docs[0].empresa_nome, opcoes: op, transacao: transacao ? transacao.codigo : null, documentos: lista };
}

/** NF-e transportadas que já estão no SAX, não canceladas, da mesma empresa. */
async function referenciar(nota, c, empresa, t) {
	if (!c.documentos.length) return 0;
	const linhas = await b.consultar(`SELECT MIN(CODIGO) codigo FROM ${b.PRI()}.cad_nf WHERE CHAVE_NFE IN (:chaves) AND FILIAL = :empresa AND CANCELADA <> 'S' GROUP BY CHAVE_NFE`,
		{ chaves: c.documentos, empresa }, t);
	for (const l of linhas) await b.executar(`INSERT INTO ${b.PRI()}.fatur_refer (REFERENCIADOR, REFERENCIADO) VALUES (:nota, :referenciada)`, { nota, referenciada: n(l.codigo) }, t);
	return linhas.length;
}

async function gravarUm(req, d, conferido, { dados, transacao, serie }) {
	const { c, emitente } = conferido;
	const agora = hojeLocal();
	const usuarioId = n(req.userId);
	const fornecedor = await cadastros.fornecedor(emitente.codigo);
	let contaCorrente = null;
	const gravado = await b.emTransacao(null, async (t) => {
		// O documento fica travado: dois usuários lançando o mesmo CT-e não gravam duas notas
		// (o de fora não tem linha própria: trava a série, onde os dois lançamentos se encontram)
		const [linha] = d.externo
			? await b.consultar(`SELECT 0 nota FROM ${b.PRI()}.series WHERE CODIGO = :serie FOR UPDATE`, { serie: serie.codigo }, t)
			: await b.consultar(`SELECT NOTA_FISCAL_CTE_ID nota FROM ${b.PRI()}.nfe_destinadas WHERE ID = :id FOR UPDATE`, { id: d.id }, t);
		const [chave] = await b.consultar(`SELECT CODIGO, NUMERO_NF FROM ${b.PRI()}.cad_nf WHERE CHAVE_NFE = :chave AND FILIAL = :empresa AND CANCELADA <> 'S' LIMIT 1`, { chave: c.chave, empresa: d.empresa }, t);
		if (n(linha && linha.nota) || chave) throw new ErroLancamento(409, `Já lançado na nota de código ${n(linha && linha.nota) || chave.CODIGO}.`);
		const [numero] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.cad_nf WHERE FILIAL = :empresa AND SERIE = :serie AND NUMERO_NF = :numero AND CLI_FOR = 'F' AND CODIGO_CLI_FOR = :fornecedor AND CANCELADA <> 'S' LIMIT 1`,
			{ empresa: d.empresa, serie: serie.codigo, numero: c.numero, fornecedor: emitente.codigo }, t);
		if (numero) throw new ErroLancamento(409, `A transportadora já tem o conhecimento nº ${c.numero} nesta série (nota de código ${numero.CODIGO}).`);

		await travaFiscal.exigirNovos({ filial: d.empresa, serie: serie.codigo, data: dados.entrada }, 'lançar o CT-e', (m) => new ErroLancamento(409, m), t);

		const total = regras.valorFrete(c);
		if (transacao.gera_financeiro) {
			await tetoGastos.exigir(req, [{ plano: dados.plano, centro: dados.centro_custo, projeto: 0, atividade: 0, competencia: competencia(dados.entrada), valor: total }], { transaction: t });
		}
		const nota = await colunas.inserir(t, b.PRI, 'cad_nf', regras.colunasNota({
			c, dados: { ...dados, empresa: d.empresa }, transacao, serie, emitente: { ...emitente, endereco: fornecedor.endereco }, remetente: conferido.remetente,
			destinatario: conferido.destinatario, cfop: conferido.cfop, usuarioId, agora: `${agora.data} ${agora.hora}`,
		}));
		for (const m of regras.movimentos(c, transacao.credita_icms ? c.icms.aliquota : 0)) await colunas.inserir(t, b.PRI, 'mvto_cte', { CHAVE_MVTO: nota, ...m });
		let titulo = null;
		if (transacao.gera_financeiro) {
			titulo = { documento: regras.documentoTitulo(serie.nome, c.numero), valor: total.toFixed(2), vencimento: dados.vencimento, parcela: 1, fornecedor: emitente.codigo };
			titulo.codigo = await colunas.inserir(t, b.FIN, 'ct_pagar', {
				FILIAL: d.empresa, DOCUMENTO: titulo.documento, FORNECEDOR: emitente.codigo, COMPRADOR: usuarioId, VALOR: titulo.valor, VENCIMENTO: dados.vencimento, HISTORICO: '',
				CENTRO_CUSTO: dados.plano, DEPART: dados.centro_custo || 0, SERIE: serie.codigo, DATA_LANCAMENTO: agora.data, CHAVE_MVTO: nota, PARCELA: 1, TIPO_PAGAMENTO: dados.tipo_pagamento,
				COMPETENCIA: competencia(dados.entrada), JUROS: '0.00', DESCONTO: '0.00', PARCIAL: 'N',
			});
		}
		const referenciadas = await referenciar(nota, c, d.empresa, t);
		if (d.externo) await vinculo.ligar({ chave: c.chave, filial: d.empresa, nota, tipo: 'CTE' }, t);
		else await b.executar(`UPDATE ${b.PRI()}.nfe_destinadas SET NOTA_FISCAL_CTE_ID = :nota WHERE ID = :id`, { nota, id: d.id }, t);
		// Frete cobrado do vendedor das notas transportadas (conta corrente do vendedor)
		contaCorrente = await contaCorrenteVendedor.lancar(t, { nota });
		return { nota, numero: c.numero, valor: total, titulo, referenciadas, cfop: conferido.cfop, fornecedor: { codigo: emitente.codigo, nome: emitente.nome } };
	});
	await contaCorrenteVendedor.registrarLogs(req, contaCorrente || {});
	return gravado;
}

/**
 * Lança os CT-e. corpo: { ids, dados, confirmados: [ids com outro tomador] }. Dados com problema: 422 e nada é gravado.
 * Devolve { lancados, resultados: [{ id, numero, ok, mensagem, ... }], documentos } (documentos: para a auditoria).
 */
async function lancar(req, corpo = {}, documentosPedidos = lerPedidos) {
	const docs = await documentosPedidos(req, corpo);
	const empresa = docs[0].empresa;
	const op = await opcoes(empresa);
	const dados = dadosDoCorpo(corpo.dados);
	const transacao = op.transacoes.find((t) => t.codigo === dados.transacao) || null;
	const serie = transacao ? transacao.series.find((s) => s.codigo === dados.serie) || null : null;
	const acha = (lista, codigo) => lista.find((x) => x.codigo === codigo) || null;
	const erros = conferirDados(dados, {
		transacao, serie, plano: acha(op.planos, dados.plano), centro: acha(op.centros_custo, dados.centro_custo), tipo: acha(op.tipos_pagamento, dados.tipo_pagamento), hoje: op.hoje,
	});
	if (erros.length) throw new ErroLancamento(422, 'Revise os dados do lançamento.', { erros });

	const confirmados = new Set((Array.isArray(corpo.confirmados) ? corpo.confirmados : []).map(String));
	const cnpjEmpresa = await cnpjDaEmpresa(empresa);
	const resultados = [];
	for (const d of docs) {
		const base = { id: d.id, numero: d.numero, emitente: d.emitente };
		try {
			const conferido = await conferirDocumento(d, { transacao, cfop: dados.cfop || op.cfop_padrao, cnpjEmpresa });
			const problemas = [...conferido.erros];
			if (conferido.c && dados.entrada < conferido.c.emissao) problemas.push('A data de entrada é anterior à emissão do CT-e.');
			if (conferido.confirmar && !confirmados.has(String(d.id))) problemas.push(`${conferido.confirmar} Confirme para lançar.`);
			if (problemas.length) { resultados.push({ ...base, ok: false, mensagem: problemas.join(' ') }); continue; }
			const r = await gravarUm(req, d, conferido, { dados, transacao, serie });
			resultados.push({ ...base, ...r, ok: true, avisos: conferido.avisos, mensagem: `Lançado na nota de código ${r.nota}.` });
		} catch (e) {
			if (e instanceof tetoGastos.ErroTetoGastos) resultados.push({ ...base, ok: false, mensagem: e.mensagem || e.message });
			else if (e.status && e.status < 500) resultados.push({ ...base, ok: false, mensagem: e.message });
			else {
				console.error(`CT-e ${d.id}: erro ao lançar:`, e);
				resultados.push({ ...base, ok: false, mensagem: 'Não foi possível gravar este CT-e. Nada dele foi lançado.' });
			}
		}
	}
	return { empresa, lancados: resultados.filter((r) => r.ok).length, resultados };
}

module.exports = { opcoes, conferir, lancar, conferirDados, dadosDoCorpo, LIMITE };
