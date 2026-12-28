const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const acoes = require('./faturamento_acoes');
const regras = require('../../services/financeiro/faturamento_alteracoes');
const estoque = require('../../services/estoque/movimento');
const travaFiscal = require('../../services/contabil/fechamento_fiscal/trava_documentos');

/*
 * Alterações do Gerenciador de faturamentos que o SAX desktop faz pelo menu de contexto da consulta de notas
 * (VENDAS/ConsNF.pas, AlteraVend.pas, AlterarFatur.pas, CodigoRastreamento.pas, u_registromotivoinconsistencia.pas).
 * Cada rota confere a permissão, a visibilidade da nota (empresas liberadas, 033.17 e fornecedores do colaborador:
 * fora delas responde 404), grava numa transação e registra a auditoria (o "antes" é lido antes de gravar).
 *
 *   GET    /faturamentos/:id/vendedores                   vendedores/compradores da nota com a comissão gerada e paga
 *   PUT    /faturamentos/:id/vendedores/:vendedor         033.06  troca o vendedor (body { novo })
 *   DELETE /faturamentos/:id/vendedores/:vendedor         033.13  exclui o vendedor e redistribui a comissão
 *   PUT    /faturamentos/:id/itens/:item/cfop             033.15 (produto) / 033.16 (serviço)  body { tipo, cfop, similares }
 *   PUT    /faturamentos/:id/itens/:item/custo            033.16  body { tipo, custo } (custo na unidade do item)
 *   GET    /faturamentos/:id/dados                        campos de "Alterar outros dados" com as travas
 *   PUT    /faturamentos/:id/dados                        033.10 observações, 033.12 data de saída/entrada,
 *                                                         033.42 data de emissão, 033.07 os demais campos
 *   GET    /faturamentos/:id/rastreamento                 código de rastreamento
 *   PUT    /faturamentos/:id/rastreamento                 033.07
 *   PUT    /faturamentos/:id/avaliacao                    033.07  avaliação da nota (percentual e observação)
 *   PUT    /faturamentos/:id/chave                        033.07  chave da NF-e (só nota sem NF-e transmitida pelo SAX)
 *
 * Diferenças do desktop (decisões de 29/11/2026): CFOP, custos e endereço ficam bloqueados com a NF-e autorizada,
 * denegada ou cancelada (o XML já foi autorizado); a chave exige 033.07, os 44 dígitos e o dígito verificador; a
 * exclusão de vendedor redistribui a comissão pelo total dos que ficam (o desktop perdia parte); empresa, transação,
 * série e número continuam só no desktop.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const n = (v) => Number(v) || 0;
const consultar = (sql, replacements = {}, transaction = null) => db.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction = null) => db.query(sql, { replacements, transaction });
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const PERM = {
	vendedor: { codigo: '033.06', nome: 'Alterar comprador/vendedor do Faturamento' },
	dados: { codigo: '033.07', nome: 'Alterar dados do Faturamento' },
	observacoes: { codigo: '033.10', nome: 'Alterar observações do Faturamento' },
	dataSaida: { codigo: '033.12', nome: 'Alterar a Data de saída/entrada do Faturamento' },
	excluirVendedor: { codigo: '033.13', nome: 'Excluir comprador/vendedor do Faturamento' },
	cfop: { codigo: '033.15', nome: 'Alterar CFOP do item do Faturamento' },
	custo: { codigo: '033.16', nome: 'Alterar Custos do Produto/Serviço do Faturamento' },
	dataEmissao: { codigo: '033.42', nome: 'Alterar a Data de emissão do Faturamento' },
};
const semPermissao = (res, acao, p) => res.status(403).json({
	message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
});
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);

const ROTULOS = {
	vendedor: 'Vendedor/comprador', cfop: 'CFOP', custo: 'Custo', observacoes: 'Observações', data_saida: 'Data de saída/entrada',
	data_emissao: 'Data de emissão', dados1: 'Dados adicionais 1', dados2: 'Dados adicionais 2', dados3: 'Dados adicionais 3',
	dados4: 'Dados adicionais 4', dados5: 'Dados adicionais 5', centro_custo: 'Plano financeiro', depart: 'Centro de custo',
	quantidade_volumes: 'Quantidade de volumes', peso_bruto: 'Peso bruto', peso_liquido: 'Peso líquido', endereco: 'Endereço',
	numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', cep: 'CEP',
	projeto: 'Projeto', atividade: 'Atividade', cod_rastreio: 'Código de rastreamento', data_coleta: 'Data da coleta',
	data_previsao: 'Previsão de entrega', data_entrega: 'Data da entrega', avaliacao: 'Avaliação (%)', obs_avaliacao: 'Observação da avaliação',
	chave_nfe: 'Chave da NF-e',
};
const registrar = (req, nota, antes, depois, descricao = '') => auditoria.registrar(req, {
	tabela: 'cad_nf', entidade: 'Faturamento', registroId: nota.codigo, acao: 'A', antes, depois, rotulos: ROTULOS, descricao,
});

/** Nota da rota com o que as regras precisam; responde 404/422 e devolve null quando não pode seguir. */
async function carregar(req, res) {
	const codigo = n(helper.verificarDecodificarPk(req.params.id));
	const [nota] = codigo ? await consultar(
		`SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.SERIE serie, nf.NUMERO_NF numero_nf, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR codigo_cli_for,
		        nf.VEND1 vend1, IFNULL(nf.CANCELADA, 'N') cancelada, IFNULL(nf.ERRO_GRAV, 'N') erro_grav,
		        IFNULL(nf.SITUACAO_NFE, 'N') situacao_nfe, IFNULL(nf.SITUACAO_NFSE, 'N') situacao_nfse,
		        TRIM(IFNULL(nf.CHAVE_NFE, '')) chave_nfe, nf.DATA_EMISSAO data_emissao, nf.DATA_SAIDA_ENTRADA data_saida,
		        IFNULL(t.ENT_SAI, 'S') ent_sai
		   FROM ${PRI()}.cad_nf nf
		   LEFT JOIN ${PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
		  WHERE nf.CODIGO = :codigo`, { codigo }) : [];
	if (!nota || !(await acoes.visivel(req, nota.codigo))) {
		res.status(404).json({ message: 'Faturamento não encontrado.' });
		return null;
	}
	if (nota.erro_grav === 'S') {
		res.status(422).json({ message: 'Ocorreu um erro durante a gravação deste faturamento: ele deve ser excluído e refeito.' });
		return null;
	}
	nota.descricao = `NF ${nota.numero_nf}`;
	return nota;
}

/** NF-e ou NFS-e autorizada, denegada ou cancelada: o documento fiscal já foi fechado. */
const fiscalFechado = (nota) => ['A', 'D', 'C'].includes(nota.situacao_nfe) || ['A', 'C'].includes(nota.situacao_nfse);
const bloqueioFiscal = (res, oQue) => res.status(422).json({
	message: `A NF-e desta nota já foi autorizada, denegada ou cancelada: ${oQue} não pode mais ser alterado, porque o documento fiscal ficaria diferente do que a SEFAZ autorizou.`,
});
const responderErro = (res, contexto, erro) => {
	if (erro instanceof travaFiscal.ErroMesFechado) return res.status(erro.status).json({ message: erro.message });
	console.error(`Erro em ${contexto}:`, erro);
	if (!res.headersSent) res.status(500).json({ message: `Não foi possível ${contexto}. Nada foi gravado.` });
};
const parcelas = (nota) => (nota.cli_for === 'C' ? { tabela: 'ct_receb', vendedor: 'VENDEDOR' } : { tabela: 'ct_pagar', vendedor: 'COMPRADOR' });

/* ------------------------------------------------------------------ vendedores */

async function vendedoresDaNota(codigo, transaction = null) {
	return consultar(
		`SELECT vn.VENDEDOR vendedor, vn.SEQ seq, TRIM(IFNULL(NULLIF(v.APELIDO, ''), v.NOME)) nome,
		        (SELECT IFNULL(SUM(g.COMISSAO), 0) FROM ${PRI()}.comis_ger g WHERE g.COD_NF = vn.COD_NF AND g.VEND = vn.VENDEDOR) comissao_gerada,
		        (SELECT IFNULL(SUM(p.COMISSAO), 0) FROM ${PRI()}.comis_pgto p WHERE p.COD_NF = vn.COD_NF AND p.VEND = vn.VENDEDOR) comissao_a_pagar,
		        (SELECT IFNULL(SUM(p.comis_paga), 0) FROM ${PRI()}.comis_pgto p WHERE p.COD_NF = vn.COD_NF AND p.VEND = vn.VENDEDOR) comissao_paga
		   FROM ${PRI()}.vend_nf vn
		   LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = vn.VENDEDOR
		  WHERE vn.COD_NF = :codigo ORDER BY vn.SEQ, vn.CODIGO`, { codigo }, transaction);
}

module.exports.vendedores = async function (req, res) {
	try {
		const nota = await carregar(req, res);
		if (!nota) return;
		const lista = await vendedoresDaNota(nota.codigo);
		res.json({
			nota: nota.codigo,
			cli_for: nota.cli_for,
			vendedores: lista.map((v) => ({
				vendedor: n(v.vendedor), seq: n(v.seq), nome: v.nome || `Colaborador ${v.vendedor}`, principal: n(v.vendedor) === n(nota.vend1),
				comissao_gerada: Math.round(n(v.comissao_gerada) * 100) / 100, comissao_a_pagar: Math.round(n(v.comissao_a_pagar) * 100) / 100,
				comissao_paga: Math.round(n(v.comissao_paga) * 100) / 100,
			})),
		});
	} catch (erro) {
		responderErro(res, 'carregar os vendedores da nota', erro);
	}
};

module.exports.alterarVendedor = async function (req, res) {
	try {
		if (!(await pode(req, PERM.vendedor))) return semPermissao(res, 'alterar o vendedor/comprador do faturamento', PERM.vendedor);
		const nota = await carregar(req, res);
		if (!nota) return;
		const atual = n(req.params.vendedor);
		const novo = n(req.body && req.body.novo);
		if (!novo) return res.status(422).json({ message: 'Escolha o novo vendedor/comprador.' });
		if (novo === atual) return res.status(422).json({ message: 'O novo vendedor/comprador é o mesmo de agora.' });
		const lista = await vendedoresDaNota(nota.codigo);
		const linha = lista.find((v) => n(v.vendedor) === atual);
		if (!linha) return res.status(404).json({ message: 'Este vendedor/comprador não está na nota.' });
		if (lista.some((v) => n(v.vendedor) === novo)) return res.status(422).json({ message: 'O novo vendedor/comprador já está nesta nota.' });
		if (n(linha.comissao_paga) > 0) return res.status(409).json({ message: 'A comissão deste vendedor já foi paga, parcial ou integralmente: não é possível alterá-lo.' });
		const [colab] = await consultar(`SELECT CODIGO codigo, TRIM(IFNULL(NULLIF(APELIDO, ''), NOME)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :novo`, { novo });
		if (!colab) return res.status(422).json({ message: `Colaborador ${novo} não encontrado.` });

		const par = parcelas(nota);
		await db.transaction(async (t) => {
			if (n(nota.vend1) === atual) {
				await executar(`UPDATE ${PRI()}.cad_nf SET VEND1 = :novo WHERE CODIGO = :c`, { novo, c: nota.codigo }, t);
				await executar(`UPDATE ${FIN()}.${par.tabela} SET ${par.vendedor} = :novo WHERE CHAVE_MVTO = :c`, { novo, c: nota.codigo }, t);
			}
			await executar(`UPDATE ${PRI()}.vend_nf SET VENDEDOR = :novo WHERE COD_NF = :c AND VENDEDOR = :atual`, { novo, atual, c: nota.codigo }, t);
			await executar(`UPDATE ${PRI()}.comis_ger SET VEND = :novo WHERE COD_NF = :c AND VEND = :atual`, { novo, atual, c: nota.codigo }, t);
			await executar(`UPDATE ${PRI()}.comis_pgto SET VEND = :novo WHERE COD_NF = :c AND VEND = :atual`, { novo, atual, c: nota.codigo }, t);
		});
		await registrar(req, nota, { vendedor: `${atual} - ${linha.nome || ''}` }, { vendedor: `${novo} - ${colab.nome || ''}` }, `Vendedor/comprador da ${nota.descricao}`);
		res.json({ message: `Vendedor/comprador da ${nota.descricao} alterado para ${colab.nome}.` });
	} catch (erro) {
		responderErro(res, 'alterar o vendedor/comprador', erro);
	}
};

module.exports.excluirVendedor = async function (req, res) {
	try {
		if (!(await pode(req, PERM.excluirVendedor))) return semPermissao(res, 'excluir o vendedor/comprador do faturamento', PERM.excluirVendedor);
		const nota = await carregar(req, res);
		if (!nota) return;
		const excluido = n(req.params.vendedor);
		const lista = await vendedoresDaNota(nota.codigo);
		const linha = lista.find((v) => n(v.vendedor) === excluido);
		if (!linha) return res.status(404).json({ message: 'Este vendedor/comprador não está na nota.' });
		if (lista.length === 1) return res.status(422).json({ message: 'Não é possível excluir o único vendedor/comprador da nota.' });
		if (lista.some((v) => n(v.comissao_paga) > 0)) {
			return res.status(409).json({ message: 'A comissão de algum vendedor desta nota já foi paga, parcial ou integralmente: não é possível excluir o vendedor.' });
		}
		const [param] = await consultar(`SELECT IFNULL(BASE_COMPART, '') base_compart, IFNULL(COMIS_ORC, '') comis_orc, IFNULL(BASE_PEDIDO_COMPART, '') base_pedido FROM ${PRI()}.parametros LIMIT 1`).catch(() => [{}]);
		const p = param || {};
		const compartGer = p.base_compart === 'D';
		const compartPgto = p.comis_orc === 'S' ? p.base_pedido === 'D' : p.base_compart === 'D';
		const proximo = lista.filter((v) => n(v.vendedor) !== excluido).sort((a, b) => n(a.seq) - n(b.seq))[0];
		const par = parcelas(nota);

		let descartada = 0;
		await db.transaction(async (t) => {
			if (n(nota.vend1) === excluido && proximo) {
				await executar(`UPDATE ${PRI()}.cad_nf SET VEND1 = :v WHERE CODIGO = :c`, { v: n(proximo.vendedor), c: nota.codigo }, t);
				await executar(`UPDATE ${FIN()}.${par.tabela} SET ${par.vendedor} = :v WHERE CHAVE_MVTO = :c`, { v: n(proximo.vendedor), c: nota.codigo }, t);
			}
			await executar(`UPDATE ${PRI()}.vend_nf SET SEQ = SEQ - 1 WHERE COD_NF = :c AND SEQ > :seq`, { c: nota.codigo, seq: n(linha.seq) }, t);

			const ger = await consultar(`SELECT CODIGO codigo, VEND vend, BASE base, COMISSAO comissao, COD_PED cod_ped, ITEM item, TIPO tipo FROM ${PRI()}.comis_ger WHERE COD_NF = :c`, { c: nota.codigo }, t);
			descartada = regras.comissaoSemDestino(ger, excluido, (l) => `${l.cod_ped}|${l.item}|${l.tipo}`);
			for (const u of regras.redistribuirComissao(ger, excluido, (l) => `${l.cod_ped}|${l.item}|${l.tipo}`, compartGer)) {
				await executar(`UPDATE ${PRI()}.comis_ger SET BASE = :base, COMISSAO = :comissao WHERE CODIGO = :codigo`, u, t);
			}
			const pgto = await consultar(`SELECT CODIGO codigo, VEND vend, BASE base, COMISSAO comissao, COD_REC cod_rec FROM ${PRI()}.comis_pgto WHERE COD_NF = :c`, { c: nota.codigo }, t);
			for (const u of regras.redistribuirComissao(pgto, excluido, (l) => String(l.cod_rec), compartPgto)) {
				await executar(`UPDATE ${PRI()}.comis_pgto SET BASE = :base, COMISSAO = :comissao WHERE CODIGO = :codigo`, u, t);
			}
			await executar(`DELETE FROM ${PRI()}.vend_nf WHERE COD_NF = :c AND VENDEDOR = :v`, { c: nota.codigo, v: excluido }, t);
			await executar(`DELETE FROM ${PRI()}.comis_ger WHERE COD_NF = :c AND VEND = :v`, { c: nota.codigo, v: excluido }, t);
			await executar(`DELETE FROM ${PRI()}.comis_pgto WHERE COD_NF = :c AND VEND = :v`, { c: nota.codigo, v: excluido }, t);
		});
		await registrar(req, nota, { vendedor: `${excluido} - ${linha.nome || ''}` }, { vendedor: '' }, `Vendedor/comprador excluído da ${nota.descricao}`);
		const moeda = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
		res.json({
			message: `${linha.nome || 'Vendedor'} excluído da ${nota.descricao}. A comissão dele foi redistribuída entre os demais vendedores.`
				+ (descartada > 0 ? ` ${moeda(descartada)} da comissão dele estava em itens sem comissão dos outros vendedores e não foi repassada (como no MaestriaTech desktop).` : ''),
			comissao_descartada: descartada,
		});
	} catch (erro) {
		responderErro(res, 'excluir o vendedor/comprador', erro);
	}
};

/* ------------------------------------------------------------------ CFOP e custos */

async function cfopDaNota(codigo, t) {
	const prods = await consultar(`SELECT DISTINCT CFOP c FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :c AND TIPO = 'F' AND IFNULL(CFOP, '') <> '' ORDER BY ITEM`, { c: codigo }, t);
	const servs = await consultar(`SELECT DISTINCT CFOP c FROM ${PRI()}.mvto_servicos WHERE CHAVE_MVTO = :c AND IFNULL(CFOP, '') <> '' ORDER BY ITEM`, { c: codigo }, t);
	const cfop = regras.cfopsDaNota(prods.map((x) => x.c), servs.map((x) => x.c));
	await executar(`UPDATE ${PRI()}.cad_nf SET CFOP = :cfop WHERE CODIGO = :c`, { cfop, c: codigo }, t);
	return cfop;
}

module.exports.alterarCfop = async function (req, res) {
	try {
		const tipo = (req.body && req.body.tipo) === 'S' ? 'S' : 'P';
		const perm = tipo === 'S' ? PERM.custo : PERM.cfop; // serviço: 033.16, como o desktop
		if (!(await pode(req, perm))) return semPermissao(res, `alterar o CFOP do ${tipo === 'S' ? 'serviço' : 'produto'} do faturamento`, perm);
		const nota = await carregar(req, res);
		if (!nota) return;
		if (nota.cancelada === 'S') return res.status(422).json({ message: 'Esta nota está cancelada.' });
		if (fiscalFechado(nota)) return bloqueioFiscal(res, 'o CFOP');
		const v = regras.cfopValido(req.body && req.body.cfop, nota.ent_sai);
		if (!v.valido) return res.status(422).json({ message: v.motivo });
		const item = n(req.params.item);
		const similares = req.body && (req.body.similares === true || req.body.similares === 'S');
		const tabela = tipo === 'S' ? 'mvto_servicos' : 'mvto_produtos';
		const filtroTipo = tipo === 'S' ? '' : "AND TIPO IN ('F', 'ORIGEM')";
		const [atual] = await consultar(
			`SELECT ITEM item, CFOP cfop${tipo === 'P' ? ', ALIQ_SUBST aliq_subst, CST cst' : ''} FROM ${PRI()}.${tabela} WHERE CHAVE_MVTO = :c AND ITEM = :item ${filtroTipo} LIMIT 1`,
			{ c: nota.codigo, item });
		if (!atual) return res.status(404).json({ message: 'Item não encontrado na nota.' });

		let alterados = 0;
		let cfopNota = '';
		await db.transaction(async (t) => {
			await travaFiscal.exigirNotas(nota.codigo, 'alterar o CFOP', undefined, t);
			let where = `CHAVE_MVTO = :c ${filtroTipo} AND ITEM = :item`;
			if (similares) {
				if (tipo === 'S') where = 'CHAVE_MVTO = :c';
				else where = `CHAVE_MVTO = :c ${filtroTipo} AND ${regras.itemComSt(atual)
					? "(ALIQ_SUBST > 0 OR RIGHT(TRIM(CST), 2) = '60' OR RIGHT(TRIM(CST), 3) = '500')"
					: "(IFNULL(ALIQ_SUBST, 0) <= 0 AND RIGHT(TRIM(CST), 2) <> '60' AND RIGHT(TRIM(CST), 3) <> '500')"}`;
			}
			const [contagem] = await consultar(`SELECT COUNT(*) n FROM ${PRI()}.${tabela} WHERE ${where}`, { c: nota.codigo, item }, t);
			alterados = n(contagem && contagem.n);
			await executar(`UPDATE ${PRI()}.${tabela} SET CFOP = :cfop WHERE ${where}`, { cfop: v.cfop, c: nota.codigo, item }, t);
			cfopNota = await cfopDaNota(nota.codigo, t);
		});
		await registrar(req, nota, { cfop: `${tipo === 'S' ? 'Serviço' : 'Produto'} item ${item}${similares ? ' e semelhantes' : ''}: ${atual.cfop || ''}` },
			{ cfop: `${tipo === 'S' ? 'Serviço' : 'Produto'} item ${item}${similares ? ' e semelhantes' : ''}: ${v.cfop}` }, `CFOP da ${nota.descricao}`);
		res.json({ message: `CFOP alterado para ${v.cfop}${similares ? ` em ${alterados} ${alterados === 1 ? 'item' : 'itens'}` : ''}.`, cfop_nota: cfopNota, alterados });
	} catch (erro) {
		responderErro(res, 'alterar o CFOP', erro);
	}
};

module.exports.alterarCusto = async function (req, res) {
	try {
		if (!(await pode(req, PERM.custo))) return semPermissao(res, 'alterar os custos do faturamento', PERM.custo);
		const nota = await carregar(req, res);
		if (!nota) return;
		if (nota.cancelada === 'S') return res.status(422).json({ message: 'Esta nota está cancelada.' });
		if (fiscalFechado(nota)) return bloqueioFiscal(res, 'o custo');
		const tipo = (req.body && req.body.tipo) === 'S' ? 'S' : 'P';
		const custo = regras.decimal(req.body && req.body.custo, 0, 99999999);
		if (custo === undefined) return res.status(422).json({ message: 'Informe um custo válido (zero ou maior).' });
		const item = n(req.params.item);
		const [atual] = tipo === 'S'
			? await consultar(`SELECT CUSTO_MEDIO custo, 1 fator FROM ${PRI()}.mvto_servicos WHERE CHAVE_MVTO = :c AND ITEM = :item LIMIT 1`, { c: nota.codigo, item })
			: await consultar(`SELECT CUSTO_MEDIO custo, IF(FATOR_QTDE > 0, FATOR_QTDE, 1) fator FROM ${PRI()}.mvto_produtos WHERE CHAVE_MVTO = :c AND ITEM = :item AND TIPO = 'F' LIMIT 1`, { c: nota.codigo, item });
		if (!atual) return res.status(404).json({ message: 'Item não encontrado na nota.' });
		// Produto: o custo informado é o da unidade do item; o banco guarda o da unidade base (÷ fator), como o desktop
		const valorBanco = tipo === 'S' ? custo : custo / n(atual.fator);
		await db.transaction(async (t) => {
			await travaFiscal.exigirNotas(nota.codigo, 'alterar o custo', undefined, t);
			if (tipo === 'S') await executar(`UPDATE ${PRI()}.mvto_servicos SET CUSTO_MEDIO = :v, ULT_CUSTO = :v WHERE CHAVE_MVTO = :c AND ITEM = :item`, { v: valorBanco, c: nota.codigo, item }, t);
			else await estoque.alterarCustoItemFaturamento({ faturamento: nota.codigo, item, custo: valorBanco }, { transaction: t });
		});
		const antes = Math.round(n(atual.custo) * n(atual.fator) * 100) / 100;
		await registrar(req, nota, { custo: `${tipo === 'S' ? 'Serviço' : 'Produto'} item ${item}: ${antes}` }, { custo: `${tipo === 'S' ? 'Serviço' : 'Produto'} item ${item}: ${custo}` }, `Custo da ${nota.descricao}`);
		res.json({ message: `Custo do item ${item} alterado.` });
	} catch (erro) {
		responderErro(res, 'alterar o custo', erro);
	}
};

/* ------------------------------------------------------------------ outros dados */

const CAMPOS_TEXTO = { dados1: 'DADOS1', dados2: 'DADOS2', dados3: 'DADOS3', dados4: 'DADOS4', dados5: 'DADOS5' };
const CAMPOS_ENDERECO = { endereco: ['ENDERECO_CLI_FOR', 100], numero: ['NUMERO_CLI_FOR', 100], complemento: ['COMPLEMENTO_CLI_FOR', 255], bairro: ['BAIRRO_CLI_FOR', 100], cidade: ['CIDADE_CLI_FOR', 100], estado: ['ESTADO_CLI_FOR', 2], cep: ['CEP_CLI_FOR', 9] };

/** Continuam liberados com o mês fiscal fechado (classificação financeira, fora da escrita fiscal). */
const CAMPOS_FINANCEIROS = ['centro_custo', 'depart', 'projeto', 'atividade'];

async function dadosAtuais(codigo) {
	const [d] = await consultar(
		`SELECT CAST(nf.OBSERVACOES AS CHAR) observacoes, nf.DATA_SAIDA_ENTRADA data_saida, nf.DATA_EMISSAO data_emissao,
		        nf.DADOS1 dados1, nf.DADOS2 dados2, nf.DADOS3 dados3, nf.DADOS4 dados4, nf.DADOS5 dados5,
		        IFNULL(nf.CENTRO_CUSTO, 0) centro_custo, IFNULL(nf.DEPART, 0) depart, IFNULL(nf.QUANTIDADE, 0) quantidade_volumes,
		        IFNULL(nf.PESO_BRUTO, 0) peso_bruto, IFNULL(nf.PESO_LIQUIDO, 0) peso_liquido,
		        nf.ENDERECO_CLI_FOR endereco, nf.NUMERO_CLI_FOR numero, nf.COMPLEMENTO_CLI_FOR complemento, nf.BAIRRO_CLI_FOR bairro,
		        nf.CIDADE_CLI_FOR cidade, nf.ESTADO_CLI_FOR estado, nf.CEP_CLI_FOR cep,
		        TRIM(pf.NOME) centro_custo_nome, TRIM(cc.NOME) depart_nome
		   FROM ${PRI()}.cad_nf nf
		   LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = nf.CENTRO_CUSTO
		   LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = nf.DEPART
		  WHERE nf.CODIGO = :codigo`, { codigo }).catch(async () => consultar(
		`SELECT CAST(nf.OBSERVACOES AS CHAR) observacoes, nf.DATA_SAIDA_ENTRADA data_saida, nf.DATA_EMISSAO data_emissao,
		        nf.DADOS1 dados1, nf.DADOS2 dados2, nf.DADOS3 dados3, nf.DADOS4 dados4, nf.DADOS5 dados5,
		        IFNULL(nf.CENTRO_CUSTO, 0) centro_custo, IFNULL(nf.DEPART, 0) depart, IFNULL(nf.QUANTIDADE, 0) quantidade_volumes,
		        IFNULL(nf.PESO_BRUTO, 0) peso_bruto, IFNULL(nf.PESO_LIQUIDO, 0) peso_liquido,
		        nf.ENDERECO_CLI_FOR endereco, nf.NUMERO_CLI_FOR numero, nf.COMPLEMENTO_CLI_FOR complemento, nf.BAIRRO_CLI_FOR bairro,
		        nf.CIDADE_CLI_FOR cidade, nf.ESTADO_CLI_FOR estado, nf.CEP_CLI_FOR cep
		   FROM ${PRI()}.cad_nf nf WHERE nf.CODIGO = :codigo`, { codigo }));
	if (!d) return null;
	const [proj] = await consultar(`SELECT MAX(IFNULL(ID_PROJETO, 0)) projeto, MAX(IFNULL(ID_ATIVIDADE, 0)) atividade FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO = :c
		UNION ALL SELECT MAX(IFNULL(ID_PROJETO, 0)), MAX(IFNULL(ID_ATIVIDADE, 0)) FROM ${FIN()}.ct_pagar WHERE CHAVE_MVTO = :c`, { c: codigo }).catch(() => []);
	const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
	return {
		...d,
		observacoes: texto(d.observacoes), data_saida: dataIso(d.data_saida), data_emissao: dataIso(d.data_emissao),
		...Object.fromEntries(Object.keys(CAMPOS_TEXTO).map((k) => [k, texto(d[k])])),
		...Object.fromEntries(Object.keys(CAMPOS_ENDERECO).map((k) => [k, texto(d[k])])),
		centro_custo: n(d.centro_custo), depart: n(d.depart), quantidade_volumes: n(d.quantidade_volumes), peso_bruto: n(d.peso_bruto), peso_liquido: n(d.peso_liquido),
		centro_custo_nome: texto(d.centro_custo_nome), depart_nome: texto(d.depart_nome),
		projeto: n(proj && proj.projeto), atividade: n(proj && proj.atividade),
	};
}

/** Travas e permissões dos campos para a tela. */
async function travas(req, nota) {
	const [obs, saida, emissao, dados] = await Promise.all([pode(req, PERM.observacoes), pode(req, PERM.dataSaida), pode(req, PERM.dataEmissao), pode(req, PERM.dados)]);
	const mes = (await travaFiscal.motivosNotas(nota.codigo)).get(n(nota.codigo));
	const fechada = nota.cancelada === 'S' || ['D', 'C'].includes(nota.situacao_nfe);
	return {
		nota_bloqueada: fechada ? (nota.cancelada === 'S' ? 'Esta nota está cancelada: os dados não podem ser alterados.' : 'A NF-e desta nota foi denegada ou cancelada: os dados não podem ser alterados.') : '',
		mes_fechado: mes ? `Nota de ${mes}. Só o plano financeiro, o centro de custo e o projeto podem ser alterados.` : '',
		observacoes: obs, data_saida: saida,
		data_emissao: emissao && nota.situacao_nfe !== 'A',
		data_emissao_motivo: nota.situacao_nfe === 'A' ? 'A NF-e já foi autorizada: a data de emissão não pode mudar.' : '',
		demais: dados,
		endereco: dados && !['A', 'T', 'P'].includes(nota.situacao_nfe),
		endereco_motivo: ['A', 'T', 'P'].includes(nota.situacao_nfe) ? 'A NF-e já foi transmitida: o endereço de entrega não pode mudar.' : '',
		permissoes: { observacoes: PERM.observacoes, data_saida: PERM.dataSaida, data_emissao: PERM.dataEmissao, demais: PERM.dados },
	};
}

module.exports.dados = async function (req, res) {
	try {
		const nota = await carregar(req, res);
		if (!nota) return;
		res.json({ dados: await dadosAtuais(nota.codigo), travas: await travas(req, nota), ent_sai: nota.ent_sai });
	} catch (erro) {
		responderErro(res, 'carregar os dados da nota', erro);
	}
};

module.exports.alterarDados = async function (req, res) {
	try {
		const nota = await carregar(req, res);
		if (!nota) return;
		const tr = await travas(req, nota);
		if (tr.nota_bloqueada) return res.status(422).json({ message: tr.nota_bloqueada });
		const antes = await dadosAtuais(nota.codigo);
		const corpo = req.body || {};
		const tem = (k) => Object.prototype.hasOwnProperty.call(corpo, k);
		const erros = [];
		const negar = [];
		const novo = {};

		if (tem('observacoes') && String(corpo.observacoes || '').trim() !== antes.observacoes) {
			if (!tr.observacoes) negar.push(PERM.observacoes);
			else novo.observacoes = String(corpo.observacoes || '').trim().slice(0, 65000);
		}
		if (tem('data_saida') && corpo.data_saida !== antes.data_saida) {
			const d = regras.data(corpo.data_saida);
			if (!tr.data_saida) negar.push(PERM.dataSaida);
			else if (!d) erros.push('Data de saída/entrada inválida.');
			else novo.data_saida = d;
		}
		if (tem('data_emissao') && corpo.data_emissao !== antes.data_emissao) {
			const d = regras.data(corpo.data_emissao);
			if (nota.situacao_nfe === 'A') erros.push(tr.data_emissao_motivo);
			else if (!(await pode(req, PERM.dataEmissao))) negar.push(PERM.dataEmissao);
			else if (!d) erros.push('Data de emissão inválida.');
			else novo.data_emissao = d;
		}
		const demais = {};
		for (const k of Object.keys(CAMPOS_TEXTO)) if (tem(k) && String(corpo[k] || '').trim() !== antes[k]) demais[k] = String(corpo[k] || '').trim().slice(0, 300);
		for (const k of ['centro_custo', 'depart', 'projeto', 'atividade']) if (tem(k) && n(corpo[k]) !== antes[k]) demais[k] = n(corpo[k]);
		for (const k of ['quantidade_volumes', 'peso_bruto', 'peso_liquido']) {
			if (!tem(k)) continue;
			const v = regras.decimal(corpo[k], 0, 99999999);
			if (v === undefined) erros.push(`${ROTULOS[k]} inválido.`);
			else if (v !== antes[k]) demais[k] = v;
		}
		const endereco = {};
		for (const [k, [, tam]] of Object.entries(CAMPOS_ENDERECO)) {
			if (!tem(k)) continue;
			let v = String(corpo[k] || '').trim();
			if (k === 'estado') v = v.toUpperCase();
			if (v !== antes[k]) endereco[k] = v.slice(0, tam);
		}
		if (Object.keys(demais).length && !tr.demais) negar.push(PERM.dados);
		if (Object.keys(endereco).length) {
			if (!tr.demais) negar.push(PERM.dados);
			else if (!tr.endereco) erros.push(tr.endereco_motivo);
		}
		if (negar.length) {
			const p = negar[0];
			return semPermissao(res, `alterar ${p === PERM.dados ? 'esses dados' : p.nome.replace(/^Alterar /, '').toLowerCase()} do faturamento`, p);
		}
		// Códigos que precisam existir (o desktop grava 0 para "sem vínculo")
		const existe = async (sql, v) => !v || (await consultar(sql, { v }).catch(() => [])).length > 0;
		if (demais.centro_custo && !(await existe(`SELECT 1 FROM ${PRI()}.plano_financeiro WHERE CODIGO = :v`, demais.centro_custo))) erros.push(`Plano financeiro ${demais.centro_custo} não encontrado.`);
		if (demais.depart && !(await existe(`SELECT 1 FROM ${PRI()}.centro_custo WHERE CODIGO = :v`, demais.depart))) erros.push(`Centro de custo ${demais.depart} não encontrado.`);
		if (demais.projeto && !(await existe(`SELECT 1 FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, demais.projeto))) erros.push(`Projeto ${demais.projeto} não encontrado.`);
		if (erros.length) return res.status(422).json({ message: `Corrija os dados:<br>- ${erros.join('<br>- ')}`, erros });
		Object.assign(novo, demais, endereco);
		if (!Object.keys(novo).length) return res.json({ message: 'Nada foi alterado.' });

		const [param] = await consultar(`SELECT IFNULL(LIBER_COMIS, '') liber_comis, IFNULL(TIPO_PGTO_COMIS, '') tipo_pgto FROM ${PRI()}.parametros LIMIT 1`).catch(() => [{}]);
		const par = parcelas(nota);
		await db.transaction(async (t) => {
			if (Object.keys(novo).some((k) => !CAMPOS_FINANCEIROS.includes(k))) await travaFiscal.exigirNotas(nota.codigo, 'alterar os dados da nota', undefined, t);
			if ('data_saida' in novo) await travaFiscal.exigirNovos({ filial: nota.filial, serie: nota.serie, data: novo.data_saida }, 'passar a nota para esse mês', undefined, t);
			const sets = [];
			const v = { c: nota.codigo };
			const set = (col, chave, valor) => { sets.push(`${col} = :${chave}`); v[chave] = valor; };
			if ('observacoes' in novo) set('OBSERVACOES', 'observacoes', novo.observacoes);
			if ('data_saida' in novo) set('DATA_SAIDA_ENTRADA', 'data_saida', novo.data_saida);
			if ('data_emissao' in novo) set('DATA_EMISSAO', 'data_emissao', novo.data_emissao);
			for (const [k, col] of Object.entries(CAMPOS_TEXTO)) if (k in novo) set(col, k, novo[k]);
			if ('centro_custo' in novo) set('CENTRO_CUSTO', 'centro_custo', novo.centro_custo);
			if ('depart' in novo) set('DEPART', 'depart', novo.depart);
			if ('quantidade_volumes' in novo) set('QUANTIDADE', 'quantidade_volumes', novo.quantidade_volumes);
			if ('peso_bruto' in novo) set('PESO_BRUTO', 'peso_bruto', novo.peso_bruto);
			if ('peso_liquido' in novo) set('PESO_LIQUIDO', 'peso_liquido', novo.peso_liquido);
			for (const [k, [col]] of Object.entries(CAMPOS_ENDERECO)) if (k in novo) set(col, `end_${k}`, novo[k]);
			if (sets.length) await executar(`UPDATE ${PRI()}.cad_nf SET ${sets.join(', ')} WHERE CODIGO = :c`, v, t);

			// Parcelas: plano, centro de custo, projeto e a data de lançamento (= emissão), como o desktop
			const setsParc = [];
			if ('centro_custo' in novo) setsParc.push('CENTRO_CUSTO = :centro_custo');
			if ('depart' in novo) setsParc.push('DEPART = :depart');
			if ('data_emissao' in novo) setsParc.push('DATA_LANCAMENTO = :data_emissao');
			if ('projeto' in novo) setsParc.push('ID_PROJETO = :projeto');
			if ('atividade' in novo) setsParc.push('ID_ATIVIDADE = :atividade');
			if (setsParc.length) {
				await executar(`UPDATE ${FIN()}.${par.tabela} SET ${setsParc.join(', ')} WHERE CHAVE_MVTO = :c`,
					{ c: nota.codigo, centro_custo: novo.centro_custo, depart: novo.depart, data_emissao: novo.data_emissao, projeto: novo.projeto || null, atividade: novo.atividade || null }, t);
			}
			if ('data_emissao' in novo && param && param.liber_comis === 'AF') {
				await executar(`UPDATE ${PRI()}.comis_pgto SET DATA_LIB = :d WHERE COD_NF = :c`, { d: novo.data_emissao, c: nota.codigo }, t);
			}
			if ('data_saida' in novo) {
				// Movimentos da nota acompanham a nova data (estoque, saldos, serviços e comissão), como o desktop
				const hora = new Date().toTimeString().slice(0, 8);
				await estoque.alterarDataFaturamento({ faturamento: nota.codigo, data: novo.data_saida, hora }, { transaction: t });
				await executar(`UPDATE ${PRI()}.mvto_servicos SET DATA_MVTO = :d WHERE CHAVE_MVTO = :c`, { d: novo.data_saida, c: nota.codigo }, t);
				const venc = param && ['N', 'ND'].includes(param.tipo_pgto) ? ', VENCIMENTO = :d' : '';
				await executar(`UPDATE ${PRI()}.comis_pgto SET DATA_CADASTRO = :d${venc} WHERE COD_NF = :c`, { d: novo.data_saida, c: nota.codigo }, t);
			}
		});
		const depois = { ...antes, ...novo };
		await registrar(req, nota, antes, depois, `Dados da ${nota.descricao}`);
		res.json({ message: `Dados da ${nota.descricao} alterados.` });
	} catch (erro) {
		responderErro(res, 'alterar os dados da nota', erro);
	}
};

/* ------------------------------------------------------------------ rastreamento, avaliação e chave */

async function rastreamentoDaNota(codigo) {
	const [r] = await consultar(
		`SELECT CODIGO codigo, TRIM(COD_RASTREIO) cod_rastreio,
		        IF(DATA_COLETA > '1900-01-01', DATE_FORMAT(DATA_COLETA, '%Y-%m-%dT%H:%i'), NULL) data_coleta,
		        IF(DATA_PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_PREVISAO_ENTREGA, '%Y-%m-%dT%H:%i'), NULL) data_previsao,
		        IF(DATA_ENTREGA > '1900-01-01', DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%dT%H:%i'), NULL) data_entrega,
		        CAST(OBSERVACOES AS CHAR) observacoes
		   FROM ${PRI()}.codigo_rastreamento WHERE COD_NF = :codigo ORDER BY CODIGO DESC LIMIT 1`, { codigo });
	return r ? { ...r, observacoes: String(r.observacoes || '').trim() } : null;
}

module.exports.rastreamento = async function (req, res) {
	try {
		const nota = await carregar(req, res);
		if (!nota) return;
		res.json({ rastreamento: await rastreamentoDaNota(nota.codigo), pode_alterar: await pode(req, PERM.dados), permissao: PERM.dados });
	} catch (erro) {
		responderErro(res, 'carregar o rastreamento', erro);
	}
};

module.exports.alterarRastreamento = async function (req, res) {
	try {
		if (!(await pode(req, PERM.dados))) return semPermissao(res, 'alterar o código de rastreamento do faturamento', PERM.dados);
		const nota = await carregar(req, res);
		if (!nota) return;
		const c = req.body || {};
		const codigoRastreio = String(c.cod_rastreio || '').trim().toUpperCase();
		const datas = { data_coleta: regras.dataHora(c.data_coleta), data_previsao: regras.dataHora(c.data_previsao), data_entrega: regras.dataHora(c.data_entrega) };
		const erros = [];
		if (!codigoRastreio) erros.push('Informe o código de rastreamento.');
		if (codigoRastreio.length > 20) erros.push('O código de rastreamento tem no máximo 20 caracteres.');
		for (const [k, v] of Object.entries(datas)) if (v === undefined) erros.push(`${ROTULOS[k]} inválida.`);
		if (datas.data_entrega && datas.data_coleta && datas.data_entrega < datas.data_coleta) erros.push('A data da entrega é anterior à da coleta.');
		if (erros.length) return res.status(422).json({ message: `Corrija os dados:<br>- ${erros.join('<br>- ')}`, erros });
		const observacoes = String(c.observacoes || '').trim().slice(0, 60000);
		const antes = await rastreamentoDaNota(nota.codigo);
		// Data vazia volta ao valor padrão da coluna (a data "zero" que o desktop usa para "sem data")
		const col = (nome, chave) => (datas[chave] ? `:${chave}` : `DEFAULT(${nome})`);
		await db.transaction(async (t) => {
			if (antes) {
				await executar(`UPDATE ${PRI()}.codigo_rastreamento SET COD_RASTREIO = :cod, DATA_COLETA = ${col('DATA_COLETA', 'data_coleta')},
					DATA_PREVISAO_ENTREGA = ${col('DATA_PREVISAO_ENTREGA', 'data_previsao')}, DATA_ENTREGA = ${col('DATA_ENTREGA', 'data_entrega')}, OBSERVACOES = :obs
					WHERE CODIGO = :codigo`, { cod: codigoRastreio, obs: observacoes, codigo: antes.codigo, ...datas }, t);
			} else {
				const [ped] = await consultar(`SELECT MIN(PEDIDO) pedido FROM ${PRI()}.pedidos_nf WHERE NF = :c`, { c: nota.codigo }, t).catch(() => [{}]);
				const cols = ['COD_NF', 'COD_ORCAMENTO', 'COD_RASTREIO', 'DATA_CADASTRO', 'OBSERVACOES'];
				const vals = [':c', ':ped', ':cod', 'NOW()', ':obs'];
				for (const [chave, nome] of [['data_coleta', 'DATA_COLETA'], ['data_previsao', 'DATA_PREVISAO_ENTREGA'], ['data_entrega', 'DATA_ENTREGA']]) {
					if (datas[chave]) { cols.push(nome); vals.push(`:${chave}`); }
				}
				await executar(`INSERT INTO ${PRI()}.codigo_rastreamento (${cols.join(', ')}) VALUES (${vals.join(', ')})`,
					{ c: nota.codigo, ped: n(ped && ped.pedido), cod: codigoRastreio, obs: observacoes, ...datas }, t);
			}
		});
		const vis = (r) => (r ? { cod_rastreio: r.cod_rastreio, data_coleta: r.data_coleta, data_previsao: r.data_previsao, data_entrega: r.data_entrega, observacoes: r.observacoes } : {});
		await registrar(req, nota, vis(antes), { cod_rastreio: codigoRastreio, ...Object.fromEntries(Object.entries(datas).map(([k, v]) => [k, v ? v.slice(0, 16).replace(' ', 'T') : null])), observacoes }, `Rastreamento da ${nota.descricao}`);
		res.json({ message: 'Código de rastreamento gravado.', rastreamento: await rastreamentoDaNota(nota.codigo) });
	} catch (erro) {
		if (/Duplicate entry/i.test(String(erro && (erro.message || (erro.parent && erro.parent.sqlMessage))))) {
			return res.status(409).json({ message: 'Este código de rastreamento já está gravado para esta nota.' });
		}
		responderErro(res, 'gravar o código de rastreamento', erro);
	}
};

module.exports.alterarAvaliacao = async function (req, res) {
	try {
		if (!(await pode(req, PERM.dados))) return semPermissao(res, 'alterar a avaliação do faturamento', PERM.dados);
		const nota = await carregar(req, res);
		if (!nota) return;
		const c = req.body || {};
		const avaliacao = c.avaliacao === '' || c.avaliacao === null || c.avaliacao === undefined ? null : Number(c.avaliacao);
		if (avaliacao !== null && !(Number.isInteger(avaliacao) && avaliacao >= 0 && avaliacao <= 100)) return res.status(422).json({ message: 'A avaliação é um percentual inteiro de 0 a 100.' });
		const obs = String(c.obs_avaliacao || '').trim().slice(0, 1024);
		const [antes] = await consultar(`SELECT AVALIACAO avaliacao, IFNULL(OBS_AVALIACAO, '') obs_avaliacao FROM ${PRI()}.cad_nf WHERE CODIGO = :c`, { c: nota.codigo });
		await executar(`UPDATE ${PRI()}.cad_nf SET AVALIACAO = :a, OBS_AVALIACAO = :o WHERE CODIGO = :c`, { a: avaliacao, o: obs || null, c: nota.codigo });
		await registrar(req, nota, antes, { avaliacao, obs_avaliacao: obs }, `Avaliação da ${nota.descricao}`);
		res.json({ message: 'Avaliação gravada.' });
	} catch (erro) {
		responderErro(res, 'gravar a avaliação', erro);
	}
};

module.exports.avaliacao = async function (req, res) {
	try {
		const nota = await carregar(req, res);
		if (!nota) return;
		const [a] = await consultar(`SELECT AVALIACAO avaliacao, IFNULL(OBS_AVALIACAO, '') obs_avaliacao FROM ${PRI()}.cad_nf WHERE CODIGO = :c`, { c: nota.codigo });
		res.json({ avaliacao: a && a.avaliacao !== null ? n(a.avaliacao) : null, obs_avaliacao: (a && a.obs_avaliacao) || '', pode_alterar: await pode(req, PERM.dados), permissao: PERM.dados });
	} catch (erro) {
		responderErro(res, 'carregar a avaliação', erro);
	}
};

module.exports.alterarChave = async function (req, res) {
	try {
		if (!(await pode(req, PERM.dados))) return semPermissao(res, 'alterar a chave da NF-e do faturamento', PERM.dados);
		const nota = await carregar(req, res);
		if (!nota) return;
		if (!['N', ''].includes(nota.situacao_nfe)) {
			return res.status(422).json({ message: 'Esta nota tem NF-e transmitida pelo MaestriaTech: a chave é a do documento autorizado e não pode ser alterada.' });
		}
		const v = regras.chaveNfeValida(req.body && req.body.chave_nfe);
		if (!v.valida) return res.status(422).json({ message: v.motivo });
		const [outra] = await consultar(`SELECT CODIGO codigo, NUMERO_NF numero FROM ${PRI()}.cad_nf WHERE CHAVE_NFE = :ch AND CODIGO <> :c LIMIT 1`, { ch: v.chave, c: nota.codigo });
		if (outra) return res.status(409).json({ message: `Esta chave já está gravada na NF ${outra.numero} (código interno ${outra.codigo}).` });
		await db.transaction(async (t) => {
			await travaFiscal.exigirNotas(nota.codigo, 'alterar a chave da NF-e', undefined, t);
			await executar(`UPDATE ${PRI()}.cad_nf SET CHAVE_NFE = :ch WHERE CODIGO = :c`, { ch: v.chave, c: nota.codigo }, t);
		});
		await registrar(req, nota, { chave_nfe: nota.chave_nfe }, { chave_nfe: v.chave }, `Chave da NF-e da ${nota.descricao}`);
		res.json({ message: 'Chave da NF-e gravada.', chave_nfe: v.chave });
	} catch (erro) {
		responderErro(res, 'gravar a chave da NF-e', erro);
	}
};

/* ------------------------------------------------------------------ destino das parcelas agrupadas */

const PERM_DESTINO = { codigo: '102.07', nome: 'Origem' }; // o menu "Destino" do desktop confere 102.07
const CAMINHO_DESTINO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral';

/** GET /faturamentos/:id/destino/:agrupamento — títulos gerados pelo agrupamento das parcelas da nota (102.07). */
module.exports.destino = async function (req, res) {
	try {
		const nota = await carregar(req, res);
		if (!nota) return;
		// Contas a receber: 102.07; contas a pagar (nota de entrada): 115.06 — as duas se chamam "Origem" no desktop
		const perm = nota.cli_for === 'C' ? PERM_DESTINO : { codigo: '115.06', nome: 'Origem' };
		const caminho = nota.cli_for === 'C' ? CAMINHO_DESTINO : 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral';
		if (!(await helper.verificarPermissao(perm.codigo, req.userId))) {
			return res.status(403).json({ message: `Você não tem permissão para ver o destino das parcelas agrupadas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${perm.nome} (${perm.codigo})</small>` });
		}
		const agrup = n(req.params.agrupamento);
		const par = parcelas(nota);
		// Só agrupamentos que recebem parcelas desta nota
		const [daNota] = await consultar(`SELECT 1 ok FROM ${FIN()}.${par.tabela} WHERE CHAVE_MVTO = :c AND AGRUP_DESTINO = :a LIMIT 1`, { c: nota.codigo, a: agrup });
		if (!agrup || !daNota) return res.status(404).json({ message: 'Agrupamento não encontrado nas parcelas desta nota.' });
		const titulos = await consultar(
			`SELECT CODIGO codigo, PARCELA parcela, DOCUMENTO documento, VALOR valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento,
			        VALOR_PAGO valor_pago, IF(DATA_PGTO > '1900-01-01', DATE_FORMAT(DATA_PGTO, '%Y-%m-%d'), NULL) data_pagamento
			   FROM ${FIN()}.${par.tabela} WHERE AGRUP_ORIGEM = :a ORDER BY VENCIMENTO, PARCELA, CODIGO`, { a: agrup });
		const origem = await consultar(`SELECT CODIGO codigo, PARCELA parcela, DOCUMENTO documento, VALOR valor FROM ${FIN()}.${par.tabela} WHERE AGRUP_DESTINO = :a ORDER BY CHAVE_MVTO, PARCELA`, { a: agrup });
		res.json({ agrupamento: agrup, tipo: par.tabela === 'ct_receb' ? 'R' : 'P', titulos, origem });
	} catch (erro) {
		responderErro(res, 'consultar o destino das parcelas', erro);
	}
};

module.exports._interno = { carregar, fiscalFechado, travas, PERM };
