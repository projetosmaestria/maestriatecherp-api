const documentos = require('../../../utils/documentos');
const caixa = require('../../financeiro/caixa_balcao');
const c = require('../conferencia/comum');
const regras = require('./regras');
const ctx = require('./contexto');
const estacao = require('./estacao');
const fiscal = require('./fiscal');
const lotes = require('./lotes');

/*
 * Vendas já gravadas do SAX PDV (etapa 4): a lista do caixa aberto (reimprimir e cancelar), as NFC-e pendentes da
 * estação, os dados do cupom impresso (DANFCE ou comprovante não fiscal, montado em ESC/POS na estação) e a nova
 * tentativa da NFC-e, com a correção do CPF/nome do consumidor quando a nota ainda não foi enviada.
 */

const SQL_VENDA = () => `SELECT V.ID, V.CHAVE, V.ESTACAO_ID, V.FILIAL, V.USUARIO_ID, V.CAIXA_SESSAO_ID, V.FATURAMENTO_ID, V.ORIGEM, V.SITUACAO, V.TOTAL, V.PAGAMENTOS,
		V.VENDIDA_EM, V.RECEBIDA_EM, V.CANCELADA_EM, V.MOTIVO_CANCELAMENTO,
		N.NUMERO_NF, N.DATA_EMISSAO, N.HORA_SAIDA_ENTRADA, N.TOTAL_PRODUTOS, N.DESC_PROD, N.VALOR_OUTRAS_DESPESAS, N.VALOR_FRETE, N.TOTAL_NF, N.CANCELADA,
		N.SITUACAO_NFE, N.CHAVE_NFE, N.PROTOCOLO_NFE, N.AMBIENTE_NFE, N.ULT_MOTIVO_NFE, N.CODIGO_CLI_FOR,
		S.SERIE AS SERIE_NUM, TRIM(S.NOME) AS SERIE_NOME, TRIM(S.MODELO) AS MODELO, TRIM(S.TIPO_IMPR) AS TIPO_IMPR,
		TRIM(E.NOME) AS ESTACAO_NOME, TRIM(E.DESCRICAO) AS ESTACAO_DESCRICAO
	FROM ${c.PRI()}.pdv_venda V
	JOIN ${c.PRI()}.cad_nf N ON N.CODIGO = V.FATURAMENTO_ID
	LEFT JOIN ${c.PRI()}.series S ON S.CODIGO = N.SERIE
	LEFT JOIN ${c.PRI()}.pdv_estacao E ON E.ID = V.ESTACAO_ID`;

const json = (v) => {
	try { return v ? JSON.parse(v) : null; } catch (e) { return null; }
};

/** Linha da lista (sem os itens). */
function resumo(l) {
	const fiscalNota = c.texto(l.MODELO) === '65';
	const situacaoNfe = c.texto(l.SITUACAO_NFE) || 'N';
	return {
		chave: l.CHAVE, nota: Number(l.FATURAMENTO_ID), numero: Number(l.NUMERO_NF), serie: { nome: c.texto(l.SERIE_NOME), numero: c.texto(l.SERIE_NUM), modelo: c.texto(l.MODELO) },
		vendida_em: c.dataSql(l.VENDIDA_EM) || l.VENDIDA_EM, total: regras.r2(l.TOTAL), situacao: c.texto(l.SITUACAO), origem: c.texto(l.ORIGEM),
		documento: fiscalNota ? 'NFCE' : 'NAO_FISCAL', tipo_impressao: c.texto(l.TIPO_IMPR) || null,
		nfce: fiscalNota ? { situacao: situacaoNfe, chave: c.texto(l.CHAVE_NFE) || null, motivo: c.texto(l.ULT_MOTIVO_NFE) || null } : null,
		sessao: Number(l.CAIXA_SESSAO_ID) || null,
	};
}

/** Venda pela chave, da empresa liberada ao usuário (020.01). */
async function lerVenda(req, chave, t = null) {
	const k = c.texto(chave).toLowerCase();
	if (!/^[0-9a-f-]{36}$/.test(k)) throw new regras.ErroPdv(422, 'campos_invalidos', 'Chave de venda inválida.');
	const l = await c.primeira(`${SQL_VENDA()} WHERE V.CHAVE = :k`, { k }, t);
	if (!l) throw new regras.ErroPdv(404, 'nao_encontrada', 'Venda não encontrada.');
	await ctx.exigirAcesso(req, Number(l.FILIAL));
	return l;
}

/**
 * GET /pdv/vendas?empresa=&lista=caixa|pendentes — `caixa` (padrão): as vendas da sessão de caixa aberta do operador,
 * mais recentes primeiro; `pendentes`: NFC-e desta estação não autorizadas (não emitida, rejeitada, pendente) dos
 * últimos 30 dias, de qualquer operador.
 */
async function listar(req, query = {}) {
	const filial = c.inteiro(query.empresa);
	await ctx.exigirAcesso(req, filial);
	const est = await estacao.daMaquina(req, filial);
	if (c.texto(query.lista) === 'pendentes') {
		if (!est) return { vendas: [] };
		const linhas = await c.consultar(`${SQL_VENDA()} WHERE V.ESTACAO_ID = :est AND V.SITUACAO = 'GRAVADA' AND S.MODELO = '65'
			AND COALESCE(N.SITUACAO_NFE, '') NOT IN ('A', 'C', 'D') AND V.RECEBIDA_EM >= DATE_SUB(NOW(), INTERVAL 30 DAY)
			ORDER BY V.ID DESC LIMIT 100`, { est: est.id });
		return { vendas: linhas.map(resumo) };
	}
	const sessao = await caixa.abertaDoUsuario(null, req.userId);
	if (!sessao) return { vendas: [] };
	const linhas = await c.consultar(`${SQL_VENDA()} WHERE V.CAIXA_SESSAO_ID = :s AND V.FILIAL = :filial ORDER BY V.ID DESC LIMIT 200`, { s: sessao.id, filial });
	return { vendas: linhas.map(resumo) };
}

/** GET /pdv/vendas/:chave/cupom — tudo o que o cupom impresso mostra. */
/** Cabeçalho do cupom: razão social, CNPJ, endereço e telefone da empresa (também vai na carga da venda offline). */
async function emitenteDe(filial) {
	const emp = await c.primeira(`SELECT E.RAZAO_SOCIAL, E.NOME_FANTASIA, E.CNPJ, E.INSCRICAO, E.ENDERECO, E.NUMERO, E.COMPLEMENTO, E.BAIRRO, E.CEP, E.ESTADO, E.TELEFONE,
			COALESCE(M.NOME, E.CIDADE) AS CIDADE
		FROM ${c.PRI()}.empresas E LEFT JOIN ${c.PUB()}.municipios M ON M.CODIGO_IBGE = E.COD_CIDADE_IBGE WHERE E.FILIAL = :f`, { f: filial });
	return emp ? {
		razao_social: c.texto(emp.RAZAO_SOCIAL), nome_fantasia: c.texto(emp.NOME_FANTASIA), cnpj: c.texto(emp.CNPJ), inscricao: c.texto(emp.INSCRICAO),
		endereco: [c.texto(emp.ENDERECO), c.texto(emp.NUMERO), c.texto(emp.COMPLEMENTO), c.texto(emp.BAIRRO)].filter(Boolean).join(', '),
		cidade: c.texto(emp.CIDADE), uf: c.texto(emp.ESTADO), cep: c.texto(emp.CEP), telefone: c.texto(emp.TELEFONE),
	} : null;
}

async function cupom(req, chave) {
	const l = await lerVenda(req, chave);
	const nota = Number(l.FATURAMENTO_ID);
	const emitente = await emitenteDe(Number(l.FILIAL));
	const itens = await c.consultar(`SELECT MP.ITEM, MP.PRODUTO, MP.QUANTIDADE, MP.UNIDADE, MP.VALOR_UNITARIO, MP.VALOR_DESCONTO, MP.TOTAL,
			TRIM(P.DESCRICAO) AS DESCRICAO, TRIM(P.NUM_FABRICANTE) AS CODIGO_BARRAS
		FROM ${c.PRI()}.mvto_produtos MP LEFT JOIN ${c.PUB()}.cad_prod P ON P.CODIGO = MP.PRODUTO
		WHERE MP.TIPO = 'F' AND MP.CHAVE_MVTO = :nota ORDER BY MP.ITEM`, { nota });
	const lotesDosItens = await lotes.daVenda(nota);
	const consumidor = await c.primeira(`SELECT CPF, NOME_CLIENTE FROM ${c.PRI()}.dados_cliente_nfce WHERE FATUR = :nota LIMIT 1`, { nota });
	const cli = await c.primeira(`SELECT CODIGO, TRIM(NOME) NOME, CPF FROM ${c.PUB()}.cad_clie WHERE CODIGO = :c`, { c: Number(l.CODIGO_CLI_FOR) || 0 });
	const xml = c.texto(l.MODELO) === '65' ? await c.primeira(`SELECT XML_NFE FROM ${c.PRI()}.xml_fatur WHERE FATUR = :nota ORDER BY CODIGO DESC LIMIT 1`, { nota }) : null;
	const dadosXml = fiscal.lerXml(xml && xml.XML_NFE);
	const operador = await c.apelidoDe(l.USUARIO_ID);
	const emp2 = await ctx.empresa(Number(l.FILIAL));
	const padrao = Number(emp2.cliente_padrao) === Number(l.CODIGO_CLI_FOR);
	const docConsumidor = documentos.limpar((consumidor && consumidor.CPF) || (!padrao && cli && cli.CPF) || '');
	// nota ainda não emitida não tem AMBIENTE_NFE: vale o parâmetro da NF-e da empresa (homologação imprime "sem valor fiscal")
	let ambiente = Number(l.AMBIENTE_NFE);
	if (ambiente !== 1 && ambiente !== 2) {
		const par = await c.primeira(`SELECT AMBIENTE FROM ${c.PRI()}.param_nfe WHERE FILIAL = :f ORDER BY CODIGO LIMIT 1`, { f: Number(l.FILIAL) });
		ambiente = par ? Number(par.AMBIENTE) : 0;
	}
	return {
		...resumo(l),
		emitente,
		itens: itens.map((i) => ({
			item: Number(i.ITEM), produto: Number(i.PRODUTO), codigo: c.texto(i.CODIGO_BARRAS) || String(i.PRODUTO), descricao: c.texto(i.DESCRICAO),
			quantidade: Number(i.QUANTIDADE), unidade: c.texto(i.UNIDADE), valor_unitario: regras.r2(i.VALOR_UNITARIO), desconto: regras.r2(i.VALOR_DESCONTO), total: regras.r2(i.TOTAL),
			...(lotesDosItens.has(Number(i.ITEM)) ? { lotes: lotesDosItens.get(Number(i.ITEM)) } : {}),
		})),
		totais: {
			produtos: regras.r2(l.TOTAL_PRODUTOS), descontos: regras.r2(Number(l.DESC_PROD) || 0), acrescimos: regras.r2((Number(l.VALOR_OUTRAS_DESPESAS) || 0) + (Number(l.VALOR_FRETE) || 0)),
			total: regras.r2(l.TOTAL_NF), tributos: dadosXml.tributos,
		},
		pagamentos: json(l.PAGAMENTOS),
		consumidor: docConsumidor || (consumidor && c.texto(consumidor.NOME_CLIENTE)) || !padrao ? {
			documento: docConsumidor || null, nome: c.texto(consumidor && consumidor.NOME_CLIENTE) || (!padrao && cli ? cli.NOME : '') || null,
		} : null,
		fiscal: c.texto(l.MODELO) === '65' ? {
			chave: c.texto(l.CHAVE_NFE) || null, protocolo: Number(l.PROTOCOLO_NFE) ? c.texto(l.PROTOCOLO_NFE) : null, autorizada_em: dadosXml.recebida_em, emitida_em: dadosXml.emitida_em,
			qrcode: dadosXml.qrcode, url_consulta: dadosXml.url_consulta, homologacao: ambiente === 2, contingencia: dadosXml.contingencia,
		} : null,
		operador, estacao: c.texto(l.ESTACAO_DESCRICAO) || c.texto(l.ESTACAO_NOME),
		cancelada: c.texto(l.CANCELADA) === 'S' || c.texto(l.SITUACAO) === 'CANCELADA',
		motivo_cancelamento: c.texto(l.MOTIVO_CANCELAMENTO) || null,
	};
}

/**
 * POST /pdv/vendas/:chave/nfce — { cpf, nome }: tenta de novo a NFC-e. O CPF/nome do consumidor só é corrigido com a
 * nota ainda não enviada (não emitida ou rejeitada); pendente só se resolve consultando.
 */
async function reemitir(req, chave, corpo = {}) {
	const l = await lerVenda(req, chave);
	if (c.texto(l.MODELO) !== '65') throw new regras.ErroPdv(422, 'nao_fiscal', 'Esta venda não é NFC-e.');
	if (c.texto(l.SITUACAO) !== 'GRAVADA') throw new regras.ErroPdv(409, 'venda_cancelada', 'Esta venda foi cancelada.');
	const nota = Number(l.FATURAMENTO_ID);
	const corrigir = corpo.cpf !== undefined || corpo.nome !== undefined;
	if (corrigir) {
		const sit = c.texto(l.SITUACAO_NFE) || 'N';
		if (!['N', 'R', ''].includes(sit)) throw new regras.ErroPdv(409, 'nfce_enviada', 'A NFC-e já foi enviada: o consumidor não pode mais ser corrigido.');
		const cpf = documentos.limpar(corpo.cpf || '');
		if (cpf && !documentos.valido(cpf)) throw new regras.ErroPdv(422, 'cpf_invalido', 'CPF/CNPJ do consumidor inválido.');
		const nome = c.cortar(c.texto(corpo.nome), 80);
		await c.executar(`INSERT INTO ${c.PRI()}.dados_cliente_nfce (FATUR, NOME_CLIENTE, CPF, CEP, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, LOCALIDADE, ESTADO, COD_CIDADE_IBGE, SINCRONIZADO)
			VALUES (:nota, :nome, :cpf, '', '', '', '', '', '', '', 0, 0)
			ON DUPLICATE KEY UPDATE NOME_CLIENTE = VALUES(NOME_CLIENTE), CPF = VALUES(CPF)`, { nota, nome, cpf: cpf ? documentos.formatar(cpf) : '' });
		req.origemAuditoria = 'SAX_PDV';
		await c.logDesktop(null, req, await c.apelidoDe(req.userId), '2', `MaestriaTech PDV: CONSUMIDOR DA NFC-E ${c.texto(l.SERIE_NOME)}-${l.NUMERO_NF} CORRIGIDO PARA ${cpf ? documentos.formatar(cpf) : 'SEM CPF'}${nome ? ` / ${nome}` : ''}`);
	}
	return { chave: l.CHAVE, nota, nfce: await fiscal.emitir(nota) };
}

module.exports = { emitenteDe, SQL_VENDA, lerVenda, listar, cupom, reemitir, resumo, json };
