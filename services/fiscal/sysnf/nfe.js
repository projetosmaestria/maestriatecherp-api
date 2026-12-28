const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const colunas = require('../../vendas/nota_saida_nucleo/colunas');
const parametros = require('./parametros');
const { requisitar, chamadaPermitida } = require('./cliente');
const payload = require('./nfe_payload');
const ibptNota = require('./ibpt_nota');
const { semAcentos, somenteAscii } = require('./nfse_dps');
const { ErroDocumento, traduzir } = require('./erros');
const carta = require('./carta_correcao');
const { tipoDaNota } = require('../../../utils/notas_debito_credito');
const { lotesParaNota } = require('../../financeiro/rastreabilidade_nfe');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * NF-e (modelo 55) e NFC-e (modelo 65) pelo SysNF: emitir, consultar a situação na SEFAZ, cancelar, carta de correção (NF-e),
 * DANFE/DANFCE e XML de um faturamento (cad_nf + mvto_produtos + mvto_tributos). Segue o desktop (VENDAS/NFe.pas): o número e a
 * série vêm do faturamento (series.ULT_NF, definido ao faturar) e o resultado fica em cad_nf (CHAVE_NFE, PROTOCOLO_NFE,
 * SITUACAO_NFE, AMBIENTE_NFE, ULT_MOTIVO_NFE) e xml_fatur.XML_NFE. O ambiente da nota é param_nfe.AMBIENTE (1 produção, 2
 * homologação); o SysNF usa o ambiente do cadastro do emitente (NFC-e) e a emissão só segue se os dois forem iguais.
 *
 * Situação em cad_nf.SITUACAO_NFE: N não emitida, T emissão em andamento, R rejeitada, P pendente (sem resposta conclusiva),
 * A autorizada, D denegada, C cancelada. Regras de segurança (guia do SysNF):
 *   - o faturamento é travado (T) antes de chamar o SysNF (duas emissões do mesmo faturamento nunca correm juntas);
 *   - resposta definitiva de erro/rejeição devolve o faturamento ao estado anterior (o número fica livre para nova tentativa);
 *   - envio sem resposta conclusiva (rede, 5xx, "pendente") vira P e NUNCA é reenviado: só "consultar" resolve;
 *   - NFC-e: o SysNF chama de "rejeitado" qualquer falha de autorização, inclusive a de comunicação; por isso a rejeição só
 *     libera o número depois que a SEFAZ confirma que não recebeu a chave (cStat 217); se a consulta não for conclusiva, P.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');

const int = (v) => Math.trunc(Number(v)) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const cortar = (v, n = 255) => String(v ?? '').slice(0, n);
const ambienteApi = (a) => (int(a) === 1 ? 'producao' : 'homologacao');
const dataBrasilia = (agora) => new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10);
/** NFC-e emitida em contingência offline na estação (tpEmis 9): o XML já assinado fica em xml_fatur e só falta transmitir. */
const ehContingencia = (cab) => int(cab && cab.EMISSAO_NFE) === 9 && texto(cab && cab.SITUACAO_NFE) !== 'R';
const chaveValida = (c) => /^\d{44}$/.test(so(c)) && !/^0+$/.test(so(c)) && so(c) === texto(c);
/** XML só com ASCII: letras acentuadas viram referências numéricas (&#225;), como o desktop, que guarda a string em ANSI. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');
const justificativaLimpa = (v, max) => somenteAscii(semAcentos(texto(v))).trim().slice(0, max);

const MODELOS = {
	55: { modelo: '55', chave: 'nfe', nome: 'NF-e', danfe: 'DANFE', caminhoEmitir: '/api/v1/nfe/emitir', prefixoArquivos: '/api/v1/nfe' },
	65: { modelo: '65', chave: 'nfce', nome: 'NFC-e', danfe: 'DANFCE', caminhoEmitir: '/api/v1/emitir', prefixoArquivos: '/api/v1/nfce' },
};
const SITUACOES = { N: 'não emitida', T: 'emissão em andamento', R: 'rejeitada', P: 'pendente (sem resposta conclusiva)', A: 'autorizada', D: 'denegada', C: 'cancelada' };
const PODE_EMITIR = ['', 'N', 'R'];

/*
 * Notas de débito e de crédito (Reforma Tributária, chamados 52508 e 52439; tipos em utils/notas_debito_credito.js).
 * Lido para o envio ao SysNF (nfe_payload: finalidade 6 + tipo_nota_debito, finalidade 5 + tipo_nota_credito,
 * pagamentos_antecipados):
 *   - a nota de débito é a NF-e de uma transação com TIPO_NOTA_DEBITO (finNFe 6, tpNFDebito 01 a 09) e a de crédito, a de
 *     uma transação com TIPO_NOTA_CREDITO (finNFe 5, tpNFCredito 01 a 06). Cada coluna pode faltar na base (scripts
 *     script_nota_debito_antecipado.sql e script_notas_debito_credito_reforma.sql); sem ela, nenhuma nota é daquela espécie;
 *   - a nota de venda do pedido referencia as notas de débito emitidas (fatur_refer venda → débito, gravado no faturamento
 *     do pedido): as chaves vão no grupo gPagAntecipado (refNFe) e NÃO entre as notas referenciadas (NFref), por isso
 *     carregarDados tira as notas de débito de `referencias` da nota normal. Nas outras finalidades (devolução, débito,
 *     crédito) não há gPagAntecipado e elas ficam no NFref, como no desktop (NFe.pas, finalidadeNormal).
 * Devolve { notaDebito: { tipo, finNFe, tpNFDebito } | null, notaCredito: { tipo, finNFe, tpNFCredito } | null,
 * pagamentosAntecipados: [{ nota, chave, pedido, valor }] }. Tipo gravado que não está na lista vem só com { tipo }: a
 * conferência recusa a emissão, para não sair como nota comum.
 */
async function notaDebitoDoFaturamento(fatur, t = null) {
	const f = int(fatur);
	const vazio = { notaDebito: null, notaCredito: null, pagamentosAntecipados: [] };
	const banco = String(PRI()).replace(/`/g, '');
	const [est] = f ? await b.consultar(`SELECT
			(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'transacoes' AND COLUMN_NAME = 'TIPO_NOTA_DEBITO') AS coluna,
			(SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'transacoes' AND COLUMN_NAME = 'TIPO_NOTA_CREDITO') AS coluna_credito,
			(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'nota_debito_antecipacao') AS tabela`, { banco }, t) : [];
	const temDebito = Number(est && est.coluna) > 0;
	const temCredito = Number(est && est.coluna_credito) > 0;
	if (!temDebito && !temCredito) return vazio;
	const [nf] = await b.consultar(`SELECT ${temDebito ? 'T.TIPO_NOTA_DEBITO' : 'NULL AS TIPO_NOTA_DEBITO'}, ${temCredito ? 'T.TIPO_NOTA_CREDITO' : 'NULL AS TIPO_NOTA_CREDITO'} FROM ${PRI()}.cad_nf N
		LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO WHERE N.CODIGO = :f`, { f }, t);
	const tn = tipoDaNota(nf);
	const paraEnvio = (campo) => (tn.desconhecido ? { tipo: tn.tipo } : { tipo: tn.tipo, finNFe: tn.finalidade, [campo]: tn.codigo });
	const notaDebito = tn && tn.especie === 'DEBITO' ? paraEnvio('tpNFDebito') : null;
	const notaCredito = tn && tn.especie === 'CREDITO' ? paraEnvio('tpNFCredito') : null;
	if (!temDebito) return { notaDebito, notaCredito, pagamentosAntecipados: [] };
	// Notas de débito que esta nota (de venda) referencia, com o pedido e o valor da antecipação quando houver
	const comTabela = Number(est.tabela) > 0;
	const linhas = await b.consultar(`SELECT D.CODIGO AS nota, D.CHAVE_NFE AS chave${comTabela ? ', A.ORCAMENTO_ID AS pedido, A.VALOR AS valor' : ''}
		FROM ${PRI()}.fatur_refer FR JOIN ${PRI()}.cad_nf D ON D.CODIGO = FR.REFERENCIADO
		JOIN ${PRI()}.transacoes TD ON TD.FILIAL = D.FILIAL AND TD.CODIGO = D.TRANSACAO AND TD.TIPO_NOTA_DEBITO = 'PAGAMENTO_ANTECIPADO'
		${comTabela ? `LEFT JOIN ${PRI()}.nota_debito_antecipacao A ON A.NOTA_DEBITO_ID = D.CODIGO` : ''}
		WHERE FR.REFERENCIADOR = :f ORDER BY D.CODIGO`, { f }, t);
	return {
		notaDebito, notaCredito,
		pagamentosAntecipados: linhas.map((l) => ({ nota: int(l.nota), chave: so(l.chave), pedido: int(l.pedido), valor: Number(l.valor) || 0 })),
	};
}
/*
 * IBS/CBS do item da NF-e (mvto_produtos_ibscbs, uma linha por item; vale a mais recente), como o desktop (NFe.pas, ADDNFe):
 * colunas IB_* lidas por nfe_payload.montarIbsCbs. IB_EXIGE_REGULAR: a classificação pede o grupo de tributação regular
 * (classificacao_tributaria_ibscbs.TRIBUTACAO_REGULAR = 'OBRIGATORIO', mesma consulta de TClassificacaoTributariaIBSCBS).
 */
const colunasIbsCbs = () => `, IB.SITUACAO_TRIBUTARIA_IBSCBS AS IB_CST, IB.CLASSIFICACAO_TRIBUTARIA_IBSCBS AS IB_CLASSIFICACAO, IB.VALOR_BASE_CALCULO AS IB_BASE,
				IB.ALIQUOTA_IBS_ESTADUAL AS IB_ALIQ_UF, IB.ALIQUOTA_IBS_MUNICIPAL AS IB_ALIQ_MUN, IB.ALIQUOTA_CBS AS IB_ALIQ_CBS,
				IB.VALOR_IBS_ESTADUAL AS IB_VALOR_UF, IB.VALOR_IBS_MUNICIPAL AS IB_VALOR_MUN, IB.VALOR_CBS AS IB_VALOR_CBS,
				IB.REDUCAO_ALIQUOTA_IBS_ESTADUAL AS IB_RED_UF, IB.REDUCAO_ALIQUOTA_IBS_MUNICIPAL AS IB_RED_MUN, IB.REDUCAO_ALIQUOTA_CBS AS IB_RED_CBS,
				IB.ALIQUOTA_EFETIVA_IBS_ESTADUAL AS IB_EFET_UF, IB.ALIQUOTA_EFETIVA_IBS_MUNICIPAL AS IB_EFET_MUN, IB.ALIQUOTA_EFETIVA_CBS AS IB_EFET_CBS,
				IB.DIFERIMENTO_IBS_ESTADUAL AS IB_DIF_UF, IB.DIFERIMENTO_IBS_MUNICIPAL AS IB_DIF_MUN, IB.DIFERIMENTO_CBS AS IB_DIF_CBS,
				IB.VALOR_DIFERIMENTO_IBS_ESTADUAL AS IB_VDIF_UF, IB.VALOR_DIFERIMENTO_IBS_MUNICIPAL AS IB_VDIF_MUN, IB.VALOR_DIFERIMENTO_CBS AS IB_VDIF_CBS,
				IB.DEVOLUCAO_IBS_ESTADUAL AS IB_DEV_UF, IB.DEVOLUCAO_IBS_MUNICIPAL AS IB_DEV_MUN, IB.DEVOLUCAO_CBS AS IB_DEV_CBS,
				IB.VALOR_DEVOLUCAO_IBS_ESTADUAL AS IB_VDEV_UF, IB.VALOR_DEVOLUCAO_IBS_MUNICIPAL AS IB_VDEV_MUN, IB.VALOR_DEVOLUCAO_CBS AS IB_VDEV_CBS,
				IB.SITUACAO_TRIBUTARIA_REGULAR_ID AS IB_REG_CST, IB.CLASSIFICACAO_TRIBUT_REGULAR_ID AS IB_REG_CLASSIFICACAO,
				IB.ALIQUOTA_IBS_ESTADUAL_REGULAR AS IB_REG_ALIQ_UF, IB.ALIQUOTA_IBS_MUNICIPAL_REGULAR AS IB_REG_ALIQ_MUN, IB.ALIQUOTA_CBS_REGULAR AS IB_REG_ALIQ_CBS,
				IB.VALOR_IBS_ESTADUAL_REGULAR AS IB_REG_VALOR_UF, IB.VALOR_IBS_MUNICIPAL_REGULAR AS IB_REG_VALOR_MUN, IB.VALOR_CBS_REGULAR AS IB_REG_VALOR_CBS,
				(SELECT COUNT(*) FROM ${PRI()}.classificacao_tributaria_ibscbs C WHERE C.SITUACAO_TRIBUTARIA_IBSCBS_ID = IB.SITUACAO_TRIBUTARIA_IBSCBS
					AND TRIM(C.CODIGO) = TRIM(IB.CLASSIFICACAO_TRIBUTARIA_IBSCBS) AND C.TRIBUTACAO_REGULAR = 'OBRIGATORIO') AS IB_EXIGE_REGULAR`;
/** Situação do SysNF/SEFAZ → coluna SITUACAO_NFE. */
const SITUACAO_SYSNF = { autorizada: 'A', autorizado: 'A', cancelada: 'C', cancelado: 'C', denegada: 'D', denegado: 'D', rejeitada: 'R', rejeitado: 'R', pendente: 'P' };

function criar(modeloDoc) {
	const DOC = MODELOS[modeloDoc];
	const NOME = DOC.nome;

	// ------------------------------------------------------------------ leitura

	async function lerCabecalho(fatur, t = null) {
		const [n] = await b.consultar(`SELECT N.CODIGO, N.FILIAL, N.NUMERO_NF, N.SITUACAO_NFE, N.CHAVE_NFE, N.PROTOCOLO_NFE, N.AMBIENTE_NFE, N.ULT_MOTIVO_NFE,
				N.EMISSAO_NFE, N.DATA_HORA_CONTINGENCIA, S.SERIE AS SERIE_NUM, S.MODELO, S.ORIGEM
			FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE WHERE N.CODIGO = :f`, { f: int(fatur) }, t);
		if (!n) throw new ErroDocumento(404, 'Faturamento não encontrado.');
		if (texto(n.MODELO) !== DOC.modelo) throw new ErroDocumento(422, `Este faturamento não é de uma série modelo ${DOC.modelo} (${NOME}).`);
		return { ...n, SITUACAO_NFE: texto(n.SITUACAO_NFE), CHAVE_NFE: chaveValida(n.CHAVE_NFE) ? so(n.CHAVE_NFE) : '' };
	}

	async function lerParam(filial, t = null) {
		const [p] = await b.consultar(`SELECT * FROM ${PRI()}.param_nfe WHERE FILIAL = :f LIMIT 1`, { f: int(filial) }, t);
		if (!p) throw new ErroDocumento(409, 'A empresa não tem os parâmetros de NF-e/NFC-e (param_nfe).');
		return p;
	}

	async function lerEmpresa(filial, t = null) {
		const [e] = await b.consultar(`SELECT * FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: int(filial) }, t);
		if (!e) throw new ErroDocumento(404, 'Empresa não encontrada.');
		return e;
	}

	async function lerDestinatario(nf, t) {
		const cliente = texto(nf.CLI_FOR) === 'C';
		const [d] = cliente
			? await b.consultar(`SELECT C.CPF AS documento, C.NOME AS nome, C.RG AS inscricao, C.CONTRIB AS contribuinte, C.ENDERECO AS endereco, C.NUMERO AS numero,
					C.COMPLEMENTO AS complemento, C.BAIRRO AS bairro, C.COD_CIDADE_IBGE AS municipio_ibge, ME.NOME AS municipio, C.ESTADO AS uf, C.CEP AS cep, C.PAIS AS pais,
					C.TELEFONE_COM AS telefone, COALESCE(NULLIF(C.EMAIL_FISCAL, ''), C.EMAIL) AS email, C.CONSUMIDOR_FINAL AS consumidor_final
				FROM ${PUB()}.cad_clie C LEFT JOIN ${PUB()}.municipios ME ON ME.CODIGO_IBGE = C.COD_CIDADE_IBGE WHERE C.CODIGO = :c`, { c: int(nf.CODIGO_CLI_FOR) }, t)
			: await b.consultar(`SELECT F.CNPJ AS documento, F.RAZAO_SOCIAL AS nome, F.INSCRICAO AS inscricao, F.CONTRIB AS contribuinte, F.ENDERECO AS endereco, F.NUMERO AS numero,
					F.COMPLEMENTO AS complemento, F.BAIRRO AS bairro, F.COD_CIDADE_IBGE AS municipio_ibge, ME.NOME AS municipio, F.ESTADO AS uf, F.CEP AS cep, F.PAIS AS pais,
					F.TELEFONE AS telefone, F.email AS email, F.PARA_CONSUMO AS consumidor_final
				FROM ${PUB()}.cad_forn F LEFT JOIN ${PUB()}.municipios ME ON ME.CODIGO_IBGE = F.COD_CIDADE_IBGE WHERE F.CODIGO = :c`, { c: int(nf.CODIGO_CLI_FOR) }, t);
		const valido = d && (payload.cpfValido(d.documento) || payload.cnpjValido(d.documento));
		if (DOC.modelo === '65') {
			if (valido) return d;
			// consumidor identificado só na NFC-e (tela "dados do cliente da NFC-e"), como o desktop
			const [x] = await b.consultar(`SELECT CPF AS documento, NOME_CLIENTE AS nome FROM ${PRI()}.dados_cliente_nfce WHERE FATUR = :f LIMIT 1`, { f: int(nf.CODIGO) }, t);
			return x && payload.cpfValido(x.documento) ? { ...x } : null;
		}
		return d || null;
	}

	/**
	 * Rastreabilidade (grupo rastro) de cada item, em it.RASTREABILIDADE, com INFORMAR_RASTREABILIDADE_VENDAS = 'S': a linha
	 * gravada na nota ou, sem ela e na saída, os lotes do movimento. Devolve os avisos dos itens que vão sem ela.
	 */
	async function rastreabilidadeDosItens(f, itens, saida, t) {
		if (!itens.length) return [];
		let p;
		try { [p] = await b.consultar(`SELECT INFORMAR_RASTREABILIDADE_VENDAS AS LIGADO FROM ${PRI()}.parametros LIMIT 1`, {}, t); } catch (e) {
			if ((e.original || e.parent || e).errno === 1054) return []; // base sem a coluna
			throw e;
		}
		if (texto(p && p.LIGADO).toUpperCase() !== 'S') return [];
		const data = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d'), NULL)`;
		const linhas = await b.consultar(`SELECT ITEM, TRIM(NUMERO_LOTE) AS lote, QUANTIDADE_LOTE AS quantidade, ${data('DATA_FABRICACAO')} AS fabricacao, ${data('DATA_VALIDADE')} AS validade
			FROM ${PRI()}.mvto_produtos_rastreabilidade WHERE NOTA_FISCAL_ID = :f AND TRIM(NUMERO_LOTE) <> '' ORDER BY ITEM, ID`, { f }, t);
		const lotes = saida ? await b.consultar(`SELECT M.ITEM, TRIM(L.LOTE) AS lote, M.QUANTIDADE AS quantidade, ${data('L.DATA_FABRIC')} AS fabricacao, ${data('L.DATA_VALID')} AS validade
			FROM ${PRI()}.mvto_lotes_series M JOIN ${PUB()}.lotes_series L ON L.CODIGO = M.LOTE_SERIE WHERE M.TIPO = 'F' AND M.CHAVE_MVTO = :f ORDER BY M.ITEM, M.CODIGO`, { f }, t) : [];
		const avisos = [];
		itens.forEach((it, i) => {
			const doItem = (x) => int(x.ITEM) === int(it.ITEM);
			const r = lotesParaNota({ linha: linhas.find(doItem) || null, lotes: lotes.filter(doItem), rotulo: `Item ${i + 1} (produto ${it.PRODUTO})` });
			it.RASTREABILIDADE = r.lotes;
			if (r.aviso) avisos.push(r.aviso);
		});
		return avisos;
	}

	/** Tudo que o corpo de emissão precisa, lido do banco (mesmas consultas do desktop, NFe.pas). */
	async function carregarDados(fatur, t = null) {
		const f = int(fatur);
		const [nf] = await b.consultar(`SELECT N.*, T.NATUREZA, T.TIPO AS TIPO_TRANSACAO, T.GERA_FINANCEIRO AS GERA_FINANCEIRO_TRANSACAO, IF(T.ENT_SAI = 'E', '0', '1') AS ENT_SAI_TRANSACAO,
				S.SERIE AS SERIE_NUM, S.MODELO
			FROM ${PRI()}.cad_nf N
			LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE WHERE N.CODIGO = :f`, { f }, t);
		if (!nf) throw new ErroDocumento(404, 'Faturamento não encontrado.');
		if (texto(nf.MODELO) !== DOC.modelo) throw new ErroDocumento(422, `Este faturamento não é de uma série modelo ${DOC.modelo} (${NOME}).`);

		const empresa = await lerEmpresa(nf.FILIAL, t);
		const param = await lerParam(nf.FILIAL, t);
		const [mun] = await b.consultar(`SELECT NOME FROM ${PUB()}.municipios WHERE CODIGO_IBGE = :c LIMIT 1`, { c: int(empresa.COD_CIDADE_IBGE) }, t);
		const destinatario = await lerDestinatario(nf, t);

		const itens = await b.consultar(`SELECT MP.*, TR.BASE_ICMS AS T_BASE_ICMS, TR.VALOR_ICMS AS T_VALOR_ICMS, TR.VALOR_DIFER AS T_VALOR_DIFER, TR.BASE_SUBST AS T_BASE_SUBST,
				TR.VALOR_SUBST AS T_VALOR_SUBST, TR.VALOR_SUBTR AS T_VALOR_SUBTR, TR.BASE_IPI AS T_BASE_IPI, TR.VALOR_IPI AS T_VALOR_IPI, TR.BASE_PIS AS T_BASE_PIS,
				TR.BASE_COFINS AS T_BASE_COFINS, TR.BASE_PIS_COFINS AS T_BASE_PIS_COFINS, TR.VALOR_PIS AS T_VALOR_PIS, TR.VALOR_COFINS AS T_VALOR_COFINS,
				TR.BASE_FCP AS T_BASE_FCP, TR.VALOR_FCP AS T_VALOR_FCP, TR.ALIQ_CREDICMS AS T_ALIQ_CREDICMS, TR.VALOR_CREDICMS AS T_VALOR_CREDICMS,
				P.DESCRICAO, P.DESCR_REDUZ, P.APLICACAO, P.NUM_FABRICANTE, P.NUM_ORIGINAL, P.OUTRO_COD, P.PRODUTO_SEM_GTIN, P.CEST, P.CBENEF_PROD, P.ORIGEM, CF.NCM, CF.EX
				${DOC.modelo === '55' ? colunasIbsCbs() : ''}
			FROM ${PRI()}.mvto_produtos MP
			LEFT JOIN ${PRI()}.mvto_tributos TR ON TR.CHAVE_MVTO = MP.CHAVE_MVTO AND TR.ITEM = MP.ITEM AND TR.PROD_SERV = 'P'
			${DOC.modelo === '55' ? `LEFT JOIN ${PRI()}.mvto_produtos_ibscbs IB ON IB.ID = (SELECT MAX(X.ID) FROM ${PRI()}.mvto_produtos_ibscbs X WHERE X.MOVIMENTO_PRODUTO_ID = MP.CODIGO)` : ''}
			LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = MP.PRODUTO
			LEFT JOIN ${PUB()}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL
			WHERE MP.TIPO = 'F' AND MP.CHAVE_MVTO = :f ORDER BY MP.ITEM`, { f }, t);
		const avisos = await rastreabilidadeDosItens(f, itens, texto(nf.ENT_SAI_TRANSACAO) !== '0', t);

		// Valor aproximado dos tributos: linhas da Tabela IBPT (0 e 1 = produtos) dos NCMs da nota de venda
		const ncms = ibptNota.ehVenda(nf) ? ibptNota.codigos(itens) : [];
		const ibpt = ncms.length ? await b.consultar(`SELECT CODIGO, EX, ALIQNAC, ALIQIMP FROM ${PUB()}.ibpt WHERE TABELA IN (0, 1) AND CODIGO IN (:ncms)`, { ncms }, t) : [];

		const titulos = texto(nf.CLI_FOR) === 'C'
			? await b.consultar(`SELECT CR.PARCELA, CR.DOCUMENTO, CR.VENCIMENTO, CR.VALOR, CR.AGRUP_ORIGEM, TP.TIPO_RECEBIMENTO, TP.NOME
				FROM ${FIN()}.ct_receb CR JOIN ${FIN()}.tip_rece TP ON TP.CODIGO = CR.TIPO_RECEBIMENTO WHERE CR.CHAVE_MVTO = :f ORDER BY CR.PARCELA, CR.CODIGO`, { f }, t)
			: [];

		// Notas de débito de pagamento antecipado referenciadas pela nota normal vão no gPagAntecipado (notaDebitoDoFaturamento), não no NFref
		const antecipacao = await notaDebitoDoFaturamento(f, t);
		if (antecipacao.notaDebito) nf.TIPO_NOTA_DEBITO = antecipacao.notaDebito.tipo; // payload.finalidade → 6
		if (antecipacao.notaCredito) nf.TIPO_NOTA_CREDITO = antecipacao.notaCredito.tipo; // payload.finalidade → 5
		const chavesDebito = new Set(payload.finalidade(nf) === '1' ? antecipacao.pagamentosAntecipados.map((x) => x.chave) : []);
		const referencias = (await b.consultar(`SELECT N.CHAVE_NFE FROM ${PRI()}.fatur_refer FR JOIN ${PRI()}.cad_nf N ON N.CODIGO = FR.REFERENCIADO WHERE FR.REFERENCIADOR = :f`, { f }, t))
			.map((r) => so(r.CHAVE_NFE)).filter(chaveValida).filter((c) => !chavesDebito.has(c));

		let transportadora = null;
		if (DOC.modelo === '55' && int(nf.TRANSPORTADORA) > 0) {
			[transportadora] = await b.consultar(`SELECT F.CNPJ, F.CONTRIB, F.INSCRICAO, F.RAZAO_SOCIAL, ME.NOME AS MUNICIPIO, F.ESTADO,
					CONCAT_WS(', ', NULLIF(F.ENDERECO, ''), NULLIF(F.NUMERO, ''), NULLIF(F.BAIRRO, '')) AS ENDERECO_COMPLETO
				FROM ${PUB()}.cad_forn F LEFT JOIN ${PUB()}.municipios ME ON ME.CODIGO_IBGE = F.COD_CIDADE_IBGE WHERE F.CODIGO = :c`, { c: int(nf.TRANSPORTADORA) }, t);
		}

		return {
			modelo: DOC.modelo, nf, empresa, param, crt: payload.crtDaEmpresa(empresa), serieNumero: so(nf.SERIE_NUM), municipioEmpresa: mun && mun.NOME,
			destinatario, itens, ibpt, avisos, hoje: dataBrasilia(new Date()), pagamentos: titulos, duplicatas: titulos.filter((x) => int(x.AGRUP_ORIGEM) === 0), referencias, transportadora,
			ambiente: ambienteApi(param.AMBIENTE),
			// Notas de débito/crédito e pagamentos antecipados (gPagAntecipado): ver notaDebitoDoFaturamento
			notaDebito: antecipacao.notaDebito, notaCredito: antecipacao.notaCredito, pagamentosAntecipados: antecipacao.pagamentosAntecipados,
		};
	}

	// ------------------------------------------------------------------ regras de estado e configuração

	function exigirConfiguracao(config, env) {
		if (!config.emite(DOC.chave)) throw new ErroDocumento(409, `A empresa não está habilitada para emitir ${NOME} pelo SysNF (configuração do SysNF da empresa).`);
		if (!config.token) throw new ErroDocumento(409, 'O token da aplicação do SysNF (SYSNF_TOKEN) não está configurado no servidor.');
		if (!config.tokenEmitente) throw new ErroDocumento(409, 'O emitente ainda não foi cadastrado no SysNF (token do emitente ausente).');
		if (!chamadaPermitida(config.url, env || process.env)) throw new ErroDocumento(503, 'As chamadas ao SysNF real não estão liberadas neste servidor (SYSNF_LIBERADO).', { codigo: 'sysnf_nao_liberado' });
	}

	function conferirSituacaoParaEmitir(cab) {
		const s = cab.SITUACAO_NFE;
		if (s === 'A' || cab.CHAVE_NFE) {
			throw new ErroDocumento(409, `Este faturamento já possui ${NOME}${cab.CHAVE_NFE ? ` (chave ${cab.CHAVE_NFE})` : ''}. Não é permitido emitir de novo (geraria nota duplicada); use "consultar situação" para conferir.`, { situacao: s });
		}
		if (s === 'T') throw new ErroDocumento(409, `A ${NOME} deste faturamento está sendo emitida. Aguarde ou use "consultar situação".`, { situacao: s });
		if (s === 'P') throw new ErroDocumento(409, `A ${NOME} deste faturamento ficou pendente (sem resposta conclusiva do SysNF). Use "consultar situação" antes de emitir de novo: ela pode ter sido autorizada.`, { situacao: s });
		if (!PODE_EMITIR.includes(s)) throw new ErroDocumento(409, `Este faturamento tem ${NOME} ${SITUACOES[s] || s}: não pode ser emitida.`, { situacao: s });
	}

	/** O SysNF usa o ambiente do cadastro do emitente; a emissão só segue se for o mesmo da param_nfe. */
	async function conferirAmbiente(config, cnpj, ambiente, opcoes) {
		let d;
		try { d = (await requisitar(config, { caminho: `/api/v1/emitentes/${cnpj}/nfce`, comEmitente: false, http: opcoes.http, env: opcoes.env || process.env })).dados; } catch (e) { throw traduzir(e); }
		const noSysnf = texto(d && d.ambiente).toLowerCase();
		if (noSysnf && noSysnf !== ambiente) {
			throw new ErroDocumento(409, `O ambiente do emitente no SysNF é ${noSysnf}, mas o parâmetro da empresa (param_nfe) está em ${ambiente}. Acerte um dos dois antes de emitir.`, { codigo: 'ambiente_divergente' });
		}
	}

	// ------------------------------------------------------------------ gravação

	/** Trava o faturamento (T). Falha se outra emissão pegou o faturamento. */
	async function travar(cab) {
		const travou = await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFE = 'T'
			WHERE CODIGO = :c AND COALESCE(SITUACAO_NFE, 'N') IN ('N', 'R', '')`, { c: int(cab.CODIGO) });
		if (!travou) throw new ErroDocumento(409, 'Este faturamento está sendo emitido ou já foi emitido.');
	}

	async function liberar(cab, situacao, motivo) {
		try {
			await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFE = :s, ULT_MOTIVO_NFE = :m WHERE CODIGO = :c AND SITUACAO_NFE IN ('T', 'P')`,
				{ s: situacao, m: cortar(motivo), c: int(cab.CODIGO) });
		} catch (e) { console.error(`${NOME}: não foi possível liberar o faturamento após o erro:`, e.message); }
	}

	async function marcarPendente(cab, motivo, chave = '') {
		try {
			await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFE = 'P', ULT_MOTIVO_NFE = :m${chaveValida(chave) ? ', CHAVE_NFE = :chave' : ''} WHERE CODIGO = :c`,
				{ m: cortar(motivo), c: int(cab.CODIGO), ...(chaveValida(chave) ? { chave: so(chave) } : {}) });
		} catch (e) { console.error(`${NOME}: não foi possível marcar o faturamento como pendente:`, e.message); }
	}

	/** Guarda um XML em xml_fatur (uma linha por faturamento). */
	async function gravarXml(t, fatur, coluna, xml) {
		const [x] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: int(fatur) }, t);
		if (x) await b.executar(`UPDATE ${PRI()}.xml_fatur SET ${coluna} = :xml WHERE CODIGO = :c`, { xml, c: int(x.CODIGO) }, t);
		else await b.executar(`INSERT INTO ${PRI()}.xml_fatur (FATUR, ${coluna}) VALUES (:f, :xml)`, { f: int(fatur), xml }, t);
	}

	/**
	 * Grava a nota autorizada em cad_nf (tudo ou nada). O XML (nfeProc) é buscado depois, sem desfazer a autorização.
	 * NFC-e em contingência (EMISSAO_NFE 9): mantém o tipo de emissão e a data da venda (a nota vale desde a emissão offline).
	 */
	async function gravarAutorizada(cab, { chave, protocolo, ambiente, agora }) {
		const contingencia = ehContingencia(cab);
		const r = await b.emTransacao(null, async (t) => {
			await colunas.atualizar(t, PRI, 'cad_nf', {
				CHAVE_NFE: so(chave), PROTOCOLO_NFE: Number(so(protocolo)) || 0, EMISSAO_NFE: contingencia ? 9 : 1, AMBIENTE_NFE: ambiente === 'producao' ? 1 : 2,
				SITUACAO_NFE: 'A', ULT_MOTIVO_NFE: '', ...(contingencia ? {} : { DATA_EMISSAO: dataBrasilia(agora) }),
			}, { CODIGO: int(cab.CODIGO) });
		});
		// Nota com cotação Datafrete entra na fila de envio à Datafrete (como o desktop); nunca atrapalha a autorização
		await require('../../logistica/datafrete/fila').enfileirarNota(int(cab.CODIGO));
		// Etiqueta dos Correios, como o desktop. Sem esperar: a resposta da autorização não depende dos Correios; falha avisa pelo sino
		require('../../logistica/correios').aposAutorizar(int(cab.CODIGO), (require('../../../utils/contexto_requisicao').atual() || {}).userId);
		return r;
	}

	/** Busca o XML autorizado no SysNF e guarda em xml_fatur.XML_NFE. Falha não desfaz nada: devolve false. */
	async function guardarXml(config, cab, chave, opcoes) {
		try {
			const r = await requisitar(config, { caminho: `${DOC.prefixoArquivos}/${chave}/xml`, binario: true, http: opcoes.http, env: opcoes.env || process.env });
			const xml = r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
			if (!/<NFe|<nfeProc/.test(xml)) return false;
			await gravarXml(null, cab.CODIGO, 'XML_NFE', xmlAscii(xml));
			return true;
		} catch (e) { console.error(`${NOME}: XML autorizado não foi guardado:`, e.message); return false; }
	}

	// ------------------------------------------------------------------ resposta do SysNF

	const situacaoDe = (d) => SITUACAO_SYSNF[texto(d && (d.situacao || d.status)).toLowerCase()] || '';
	const protocoloDe = (d) => so((d && d.protocolo) || (d && d.sefaz && d.sefaz.protocolo) || '');
	const chaveDe = (d) => so((d && (d.chave_acesso || (d.nfce && d.nfce.chave_acesso))) || '');
	const mensagemDoSysnf = (d, e) => {
		const c = d || {};
		const erros = Array.isArray(c.erros) ? c.erros.map((x) => (typeof x === 'string' ? x : [x.codigo, x.descricao, x.correcao].filter(Boolean).join(' '))).filter(Boolean) : [];
		const cstat = c.cStat ? `${c.cStat} - ` : '';
		return [c.mensagem ? `${cstat}${c.mensagem}` : '', c.erro, ...erros, c.aviso].filter(Boolean).join(' | ') || (e && e.message) || '';
	};

	// ------------------------------------------------------------------ prévia e emissão

	/** Corpo que seria enviado (sem enviar e sem travar): serve para conferir o cadastro antes de emitir. */
	async function previa(fatur) {
		const dados = await carregarDados(fatur);
		const erros = payload.conferirDados(dados);
		let corpo = null; let totais = null;
		if (!erros.length) {
			({ corpo, totais } = payload.montarCorpo(dados));
			erros.push(...payload.conferirPagamentos(corpo, DOC.modelo));
		}
		return { pronto: !erros.length, erros, avisos: dados.avisos, ambiente: dados.ambiente, numero: int(dados.nf.NUMERO_NF), serie: dados.serieNumero, totais, corpo };
	}

	/**
	 * Espelho da NF-e para conferência, com os dados atuais do faturamento: o XML sem assinatura ou o DANFE com a faixa
	 * "ESPELHO - SEM VALOR FISCAL" (formato: 'xml' | 'pdf'). O SysNF não reserva o número, não grava e não fala com a SEFAZ;
	 * aqui também nada é travado nem gravado, por isso vale em qualquer situação da nota.
	 */
	async function espelho(fatur, { formato = 'pdf', orientacao, http, env } = {}) {
		if (DOC.modelo !== '55') throw new ErroDocumento(422, 'O espelho é só da NF-e (modelo 55).');
		if (!['pdf', 'xml'].includes(formato)) throw new ErroDocumento(422, 'O formato do espelho é pdf ou xml.');
		const cab = await lerCabecalho(fatur);
		if (texto(cab.ORIGEM) === 'T') throw new ErroDocumento(422, 'Esta NF-e é de série de terceiros: o espelho é só das notas emitidas pela empresa.');
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		const { erros, corpo } = await previa(fatur);
		if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros });
		const pdf = formato === 'pdf';
		let r;
		try {
			r = await requisitar(config, { metodo: 'POST', caminho: `/api/v1/nfe/espelho?formato=${formato}${pdf && orientacao === 'paisagem' ? '&orientacao=paisagem' : ''}`, corpo, binario: true, http, env: env || process.env });
		} catch (e) {
			// SysNF de versão anterior: a rota não existe (404 ou 405 sem código de erro)
			if ([404, 405].includes(e.status) && !e.codigo) throw new ErroDocumento(409, 'O SysNF desta empresa ainda não gera o espelho da NF-e. É preciso atualizar o SysNF.', { codigo: 'sysnf_sem_espelho' });
			const erro = traduzir(e);
			// "Dados da NF-e inválidos" sozinho não diz o que corrigir: a mensagem leva a lista do SysNF
			const lista = (Array.isArray(erro.erros) ? erro.erros : []).map((x) => (typeof x === 'string' ? x : x && x.mensagem)).filter(Boolean);
			if (lista.length) erro.message = `${erro.message} ${lista.join(' ')}`;
			throw erro;
		}
		const buffer = r.arquivo && r.arquivo.buffer;
		if (!buffer || !(pdf ? String(buffer.slice(0, 4)) === '%PDF' : /<NFe[\s>]/.test(buffer.toString('utf8')))) throw new ErroDocumento(502, 'O SysNF não devolveu o espelho da NF-e.');
		return { buffer, nome: `Espelho_NFe_${so(cab.SERIE_NUM) || 0}_${int(cab.NUMERO_NF)}.${formato}`, numero: int(cab.NUMERO_NF), formato };
	}

	/**
	 * Emite a nota do faturamento. Devolve { situacao: 'A', ... } quando o SysNF/SEFAZ autoriza. Erro:
	 *   409 já emitida / em andamento / pendente / empresa sem SysNF / ambiente divergente; 422 cadastro incompleto ou rejeitada (situacao R);
	 *   504 sem resposta conclusiva (situacao P: use consultar); 502/503 falha do SysNF.
	 */
	async function emitir(fatur, opcoes = {}) {
		const { env, agora = new Date() } = opcoes;
		const cab = await lerCabecalho(fatur);
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		conferirSituacaoParaEmitir(cab);

		const dados = await carregarDados(fatur);
		const erros = payload.conferirDados(dados);
		if (erros.length) throw new ErroDocumento(422, erros.join(' '), { erros, situacao: cab.SITUACAO_NFE || 'N' });
		let corpo;
		try { ({ corpo } = payload.montarCorpo(dados)); } catch (e) { throw new ErroDocumento(422, `Não foi possível montar a ${NOME}: ${e.message}`, { situacao: cab.SITUACAO_NFE || 'N' }); }
		const errosPag = payload.conferirPagamentos(corpo, DOC.modelo);
		if (errosPag.length) throw new ErroDocumento(422, errosPag.join(' '), { erros: errosPag, situacao: cab.SITUACAO_NFE || 'N' });

		await conferirAmbiente(config, so(dados.empresa.CNPJ), dados.ambiente, opcoes);
		await travar(cab);
		const anterior = cab.SITUACAO_NFE === 'R' ? 'R' : 'N';
		const contexto = { ambiente: dados.ambiente, agora, anterior };

		// mesma chave + mesmo corpo = o SysNF devolve a resposta original, se suportar; o número da nota é a trava principal
		const idempotencia = `sax-${cab.FILIAL}-${cab.CODIGO}-${int(cab.NUMERO_NF)}`;
		let d;
		try {
			d = (await requisitar(config, { metodo: 'POST', caminho: DOC.caminhoEmitir, corpo, idempotencia, tempoLimiteMs: 90000, http: opcoes.http, env: env || process.env })).dados;
		} catch (e) {
			return tratarErroDeEmissao(e, cab, config, contexto, opcoes);
		}
		return concluirEmissao(cab, config, d, contexto, opcoes);
	}

	async function concluirEmissao(cab, config, d, contexto, opcoes) {
		const s = situacaoDe(d);
		const chave = chaveDe(d);
		if (s === 'A') {
			if (!chaveValida(chave)) {
				await marcarPendente(cab, `O SysNF autorizou a ${NOME} mas não devolveu a chave de acesso. Use consultar situação.`);
				throw new ErroDocumento(409, `O SysNF autorizou a ${NOME}, mas não devolveu a chave de acesso. Use "consultar situação" para completar os dados.`, { situacao: 'P' });
			}
			try { await gravarAutorizada(cab, { chave, protocolo: protocoloDe(d), ambiente: contexto.ambiente, agora: contexto.agora }); } catch (e) {
				console.error(`${NOME} autorizada, falha ao gravar no faturamento:`, e.message);
				await marcarPendente(cab, `${NOME} autorizada, mas o resultado não foi gravado. Use consultar situação.`, chave);
				throw new ErroDocumento(500, `A ${NOME} foi autorizada pelo SysNF, mas não foi possível gravar o resultado no faturamento. Use "consultar situação" para completar os dados (não emita de novo).`, { situacao: 'P', chave_acesso: chave });
			}
			const xml = await guardarXml(config, cab, chave, opcoes);
			return { situacao: 'A', mensagem: `${NOME} autorizada.`, numero: int(cab.NUMERO_NF), serie: texto(cab.SERIE_NUM), chave_acesso: chave, protocolo: protocoloDe(d) || null, ambiente: contexto.ambiente, xml_gravado: xml };
		}
		if (s === 'P') {
			await marcarPendente(cab, `A ${NOME} foi enviada sem resposta conclusiva. Use consultar situação.`, chave);
			throw new ErroDocumento(504, `A ${NOME} ficou pendente (sem resposta conclusiva da SEFAZ). Use "consultar situação" antes de emitir de novo.`, { situacao: 'P', chave_acesso: chave || null });
		}
		const motivo = mensagemDoSysnf(d) || `${NOME} não autorizada.`;
		if (s === 'D') {
			await gravarSituacao(cab, 'D', motivo, d);
			throw new ErroDocumento(422, `${NOME} denegada pela SEFAZ: ${motivo}`, { situacao: 'D' });
		}
		await liberar(cab, s === 'R' ? 'R' : contexto.anterior, motivo);
		throw new ErroDocumento(422, motivo, { situacao: s === 'R' ? 'R' : contexto.anterior, erros: d.erros || [] });
	}

	/** Grava D/C (e, se vier, a chave e o protocolo) com o motivo. */
	async function gravarSituacao(cab, situacao, motivo, d = null) {
		const valores = { SITUACAO_NFE: situacao, ULT_MOTIVO_NFE: cortar(motivo) };
		const chave = chaveDe(d);
		if (chaveValida(chave)) valores.CHAVE_NFE = chave;
		if (protocoloDe(d)) valores.PROTOCOLO_NFE = Number(protocoloDe(d)) || 0;
		await b.emTransacao(null, (t) => colunas.atualizar(t, PRI, 'cad_nf', valores, { CODIGO: int(cab.CODIGO) }));
	}

	async function tratarErroDeEmissao(e, cab, config, contexto, opcoes) {
		const corpo = e.corpo || {};
		const s = situacaoDe(corpo);
		const chave = chaveDe(corpo);
		// 409 de número já usado: o SysNF já tem um documento com esse número; confere a situação dele antes de desistir
		if (e.status === 409 && (e.codigo === 'numero_ja_utilizado' || corpo.codigo === 'numero_ja_utilizado')) {
			if (chaveValida(chave)) {
				try { return await concluirPelaConsulta(cab, config, chave, contexto, opcoes); } catch (e2) { /* segue para pendente */ }
			}
			await marcarPendente(cab, `Número ${int(cab.NUMERO_NF)} já utilizado no SysNF. Use consultar situação.`, chave);
			throw new ErroDocumento(409, `O número ${int(cab.NUMERO_NF)} já foi usado no SysNF. Use "consultar situação" antes de emitir de novo.`, { situacao: 'P', chave_acesso: chaveValida(chave) ? chave : null });
		}
		// resposta definitiva e conclusiva do SysNF
		if (e.status < 500 && !e.rede) {
			if (s === 'P') return concluirEmissao(cab, config, corpo, contexto, opcoes);
			if (s === 'D') return concluirEmissao(cab, config, corpo, contexto, opcoes);
			if (s === 'R' && DOC.modelo === '65') {
				// o SysNF chama de "rejeitado" qualquer falha de autorização da NFC-e, inclusive de comunicação: a SEFAZ decide
				return confirmarRejeicaoNfce(cab, config, corpo, chave, contexto, opcoes);
			}
			if (s === 'R') return concluirEmissao(cab, config, corpo, contexto, opcoes);
			// dados recusados antes de enviar (422, 400...): nada foi emitido
			await liberar(cab, contexto.anterior, e.message);
			const t = traduzir(e);
			t.situacao = contexto.anterior;
			throw t;
		}
		// sem resposta (rede, tempo esgotado) ou erro do próprio SysNF (5xx): a nota pode ter sido enviada
		await marcarPendente(cab, 'Envio sem resposta conclusiva do SysNF. Use consultar situação.', chave);
		throw new ErroDocumento(504, `O SysNF não respondeu de forma conclusiva. A ${NOME} pode ter sido emitida: use "consultar situação" antes de emitir de novo.`, { situacao: 'P', codigo: e.codigo || null, chave_acesso: chaveValida(chave) ? chave : null });
	}

	async function confirmarRejeicaoNfce(cab, config, corpo, chave, contexto, opcoes) {
		const motivo = mensagemDoSysnf(corpo) || 'NFC-e rejeitada.';
		if (!chaveValida(chave)) {
			await marcarPendente(cab, `NFC-e rejeitada sem chave de acesso para conferir na SEFAZ: ${motivo}`);
			throw new ErroDocumento(504, 'O SysNF informou rejeição, mas não devolveu a chave para conferir na SEFAZ. Use "consultar situação" antes de emitir de novo.', { situacao: 'P' });
		}
		let r;
		try { r = await consultarNaSefaz(config, chave, so(corpo.emitente_cnpj), opcoes); } catch (e2) {
			await marcarPendente(cab, `NFC-e rejeitada (${motivo}); a conferência na SEFAZ não foi conclusiva.`, chave);
			throw new ErroDocumento(504, 'O SysNF informou rejeição, mas a SEFAZ não confirmou que a nota não existe. Use "consultar situação" antes de emitir de novo.', { situacao: 'P', chave_acesso: chave });
		}
		if (r.situacao === 'autorizada') return concluirPelaConsulta(cab, config, chave, contexto, opcoes, r);
		if (r.situacao === 'nao_consta') {
			await liberar(cab, 'R', motivo);
			throw new ErroDocumento(422, motivo, { situacao: 'R', erros: corpo.erros || [] });
		}
		await marcarPendente(cab, `NFC-e: situação ${r.situacao} na SEFAZ após rejeição (${motivo}). Use consultar situação.`, chave);
		throw new ErroDocumento(409, `A SEFAZ informa a nota como ${r.situacao}. Use "consultar situação" para atualizar o faturamento.`, { situacao: 'P', chave_acesso: chave });
	}

	/** Consulta a SEFAZ pela chave. Devolve { situacao: autorizada|cancelada|denegada|nao_consta|rejeitada|pendente|desconhecida, protocolo, cstat, motivo, bruto }. */
	async function consultarNaSefaz(config, chave, cnpj, opcoes) {
		const caminho = DOC.modelo === '55' ? `/api/v1/nfe/${chave}?sefaz=1` : `/api/v1/consultar-sefaz?chave=${chave}${so(cnpj) ? `&cnpj=${so(cnpj)}` : ''}`;
		let d;
		try { d = (await requisitar(config, { caminho, http: opcoes.http, env: opcoes.env || process.env })).dados; } catch (e) {
			// 404 da consulta: a resposta do SysNF traz a situação (NFC-e 217 = SEFAZ não conhece a chave)
			if (e.status === 404 && e.corpo && (e.corpo.sefaz || e.corpo.situacao)) d = e.corpo; else throw e;
		}
		const sefaz = d.sefaz || {};
		const cstat = texto(sefaz.cStat);
		let situacao = texto((DOC.modelo === '55' ? (cstat ? sefaz.situacao : d.situacao) : d.situacao) || '').toLowerCase();
		if (cstat === '217') situacao = 'nao_consta';
		if (DOC.modelo === '55' && cstat === '100') situacao = 'autorizada';
		if (!situacao) situacao = 'desconhecida';
		return { situacao, protocolo: protocoloDe(d), cstat, motivo: texto(sefaz.xMotivo || sefaz.mensagem || d.mensagem), bruto: d };
	}

	/** Conclui uma emissão incerta pelo que a SEFAZ responde (autorizada grava; pendente/outra situação deixa P). */
	async function concluirPelaConsulta(cab, config, chave, contexto, opcoes, ja = null) {
		const r = ja || await consultarNaSefaz(config, chave, '', opcoes);
		if (r.situacao === 'autorizada') {
			await gravarAutorizada(cab, { chave, protocolo: r.protocolo, ambiente: contexto.ambiente, agora: contexto.agora });
			const xml = await guardarXml(config, cab, chave, opcoes);
			return { situacao: 'A', mensagem: `${NOME} autorizada.`, numero: int(cab.NUMERO_NF), serie: texto(cab.SERIE_NUM), chave_acesso: chave, protocolo: r.protocolo || null, ambiente: contexto.ambiente, xml_gravado: xml };
		}
		throw new ErroDocumento(409, `A situação da ${NOME} na SEFAZ é ${r.situacao}.`, { situacao: 'P', chave_acesso: chave });
	}

	// ------------------------------------------------------------------ NFC-e em contingência offline (SAX PDV, etapa 7b)

	/** Rota do SysNF que recebe a NFC-e já assinada na estação (especificação em docs/sysnf/nfce_contingencia.md). */
	const CAMINHO_CONTINGENCIA = '/api/v1/nfce/contingencia';
	/** Prazo para transmitir a NFC-e emitida em contingência offline, contado da emissão (horas). */
	const PRAZO_CONTINGENCIA_HORAS = 24;

	/** Horas desde a emissão em contingência (DATA_HORA_CONTINGENCIA, hora de Brasília gravada sem fuso). */
	function horasEmContingencia(cab, agora = new Date()) {
		const d = cab && cab.DATA_HORA_CONTINGENCIA;
		if (!d) return null;
		const t = d instanceof Date ? d.getTime() : Date.parse(`${String(d).replace(' ', 'T')}-03:00`);
		return Number.isFinite(t) ? Math.max(0, (agora.getTime() - t) / 3600000) : null;
	}

	/** Aviso do prazo de transmissão (vazio enquanto há folga). */
	function avisoDoPrazo(cab, agora) {
		const h = horasEmContingencia(cab, agora);
		if (h === null) return '';
		if (h >= PRAZO_CONTINGENCIA_HORAS) return ` Atenção: passaram ${Math.floor(h)} horas da emissão em contingência; o prazo para transmitir é de ${PRAZO_CONTINGENCIA_HORAS} horas.`;
		if (h >= PRAZO_CONTINGENCIA_HORAS - 6) return ` Faltam ${Math.max(0, Math.ceil(PRAZO_CONTINGENCIA_HORAS - h))} horas para o fim do prazo de transmissão da contingência.`;
		return '';
	}

	/** Rejeição da NFC-e em contingência: o número volta a ficar livre para a emissão normal (tentar de novo no PDV). */
	async function rejeitarContingencia(cab, motivo) {
		await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFE = 'R', CHAVE_NFE = '', ULT_MOTIVO_NFE = :m WHERE CODIGO = :c AND SITUACAO_NFE = 'P'`,
			{ m: cortar(`NFC-e em contingência rejeitada: ${motivo} Corrija o cadastro e emita de novo (sai como NFC-e normal, com o mesmo número).`), c: int(cab.CODIGO) });
	}

	/**
	 * Transmite pelo SysNF a NFC-e emitida em contingência offline na estação (tpEmis 9, XML assinado em xml_fatur.XML_NFE).
	 * A rota do SysNF é idempotente pela chave: reenviar devolve a situação atual sem transmitir de novo. Autorizada grava
	 * protocolo e XML; sem resposta conclusiva (ou o SysNF sem a rota) continua P para a próxima tentativa; rejeitada libera
	 * o número para a emissão normal. Devolve { situacao, mensagem, chave_acesso, protocolo } ou lança ErroDocumento.
	 */
	async function transmitirContingencia(fatur, opcoes = {}) {
		if (DOC.modelo !== '65') throw new ErroDocumento(422, 'Só a NFC-e é emitida em contingência offline.');
		const { env, agora = new Date() } = opcoes;
		const cab = await lerCabecalho(fatur);
		if (int(cab.EMISSAO_NFE) !== 9) throw new ErroDocumento(422, 'Esta NFC-e não foi emitida em contingência.');
		if (['A', 'C', 'D'].includes(cab.SITUACAO_NFE)) {
			return { situacao: cab.SITUACAO_NFE, mensagem: `${NOME} ${SITUACOES[cab.SITUACAO_NFE]}.`, chave_acesso: cab.CHAVE_NFE || null, protocolo: int(cab.PROTOCOLO_NFE) ? String(cab.PROTOCOLO_NFE) : null };
		}
		if (cab.SITUACAO_NFE !== 'P' || !cab.CHAVE_NFE) throw new ErroDocumento(409, 'A NFC-e em contingência foi rejeitada: emita de novo (sai como NFC-e normal).', { situacao: cab.SITUACAO_NFE || 'N' });
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		const [x] = await b.consultar(`SELECT XML_NFE FROM ${PRI()}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: int(cab.CODIGO) });
		const xml = texto(x && x.XML_NFE);
		if (!xml.includes(cab.CHAVE_NFE)) throw new ErroDocumento(409, 'O XML assinado da NFC-e em contingência não está guardado no faturamento.');
		const empresa = await lerEmpresa(cab.FILIAL);
		const param = await lerParam(cab.FILIAL);
		const contexto = { ambiente: ambienteApi(param.AMBIENTE), agora };
		const prazo = avisoDoPrazo(cab, agora);
		const corpo = { empresa_cnpj: so(empresa.CNPJ), numero: String(int(cab.NUMERO_NF)), serie: String(int(so(cab.SERIE_NUM)) || 1), chave_acesso: cab.CHAVE_NFE, xml };

		let d;
		try {
			d = (await requisitar(config, { metodo: 'POST', caminho: CAMINHO_CONTINGENCIA, corpo, idempotencia: `sax-cont-${cab.CHAVE_NFE}`, tempoLimiteMs: 90000, http: opcoes.http, env: env || process.env })).dados;
		} catch (e) {
			const c2 = e.corpo || {};
			const s = situacaoDe(c2);
			// SysNF sem a rota (versão anterior à contingência): a nota espera, guardada no SAX
			if (e.status === 404 && !e.codigo && !s) {
				await marcarPendente(cab, `NFC-e em contingência aguardando transmissão: o SysNF ainda não recebe NFC-e em contingência.${prazo}`, cab.CHAVE_NFE);
				throw new ErroDocumento(503, `O SysNF ainda não recebe a NFC-e emitida em contingência. A nota continua guardada e será transmitida quando a rota existir.${prazo}`, { situacao: 'P', codigo: 'sysnf_sem_contingencia', chave_acesso: cab.CHAVE_NFE });
			}
			if (e.status === 409 && (e.codigo === 'numero_ja_utilizado' || c2.codigo === 'numero_ja_utilizado')) {
				await marcarPendente(cab, `O número ${int(cab.NUMERO_NF)} já tem outra NFC-e no SysNF (chave diferente da contingência). Procure o suporte.`, cab.CHAVE_NFE);
				throw new ErroDocumento(409, `O número ${int(cab.NUMERO_NF)} já tem outra NFC-e no SysNF, com chave diferente da emitida em contingência. Procure o suporte antes de qualquer outra tentativa.`, { situacao: 'P', chave_acesso: cab.CHAVE_NFE });
			}
			if (e.status < 500 && !e.rede && (s === 'R' || s === 'D' || s === 'A' || s === 'P')) d = c2;
			else if (e.status < 500 && !e.rede) {
				// XML recusado antes de transmitir (assinatura, esquema...): continua P, com o motivo; transmitir de novo não muda nada
				const motivo = mensagemDoSysnf(c2, e) || e.message;
				await marcarPendente(cab, `NFC-e em contingência recusada pelo SysNF antes da SEFAZ: ${motivo}${prazo}`, cab.CHAVE_NFE);
				throw new ErroDocumento(422, `O SysNF recusou o XML da NFC-e em contingência: ${motivo}`, { situacao: 'P', chave_acesso: cab.CHAVE_NFE });
			} else {
				await marcarPendente(cab, `NFC-e em contingência: envio sem resposta conclusiva do SysNF; será tentado de novo.${prazo}`, cab.CHAVE_NFE);
				throw new ErroDocumento(504, `O SysNF não respondeu. A NFC-e em contingência continua guardada e será transmitida de novo.${prazo}`, { situacao: 'P', chave_acesso: cab.CHAVE_NFE });
			}
		}
		const s = situacaoDe(d);
		if (s === 'A') {
			try { await gravarAutorizada(cab, { chave: cab.CHAVE_NFE, protocolo: protocoloDe(d), ambiente: contexto.ambiente, agora }); } catch (e) {
				await marcarPendente(cab, 'NFC-e em contingência autorizada, mas o resultado não foi gravado. Use consultar situação.', cab.CHAVE_NFE);
				throw new ErroDocumento(500, 'A NFC-e em contingência foi autorizada, mas não foi possível gravar o resultado. Use "consultar situação".', { situacao: 'P', chave_acesso: cab.CHAVE_NFE });
			}
			const xmlProc = texto(d.xml || d.xml_autorizado);
			let xmlGravado = false;
			if (/<nfeProc/.test(xmlProc)) { await gravarXml(null, cab.CODIGO, 'XML_NFE', xmlAscii(xmlProc)); xmlGravado = true; } else xmlGravado = await guardarXml(config, cab, cab.CHAVE_NFE, opcoes);
			return { situacao: 'A', mensagem: 'NFC-e em contingência autorizada.', numero: int(cab.NUMERO_NF), serie: texto(cab.SERIE_NUM), chave_acesso: cab.CHAVE_NFE, protocolo: protocoloDe(d) || null, ambiente: contexto.ambiente, xml_gravado: xmlGravado };
		}
		const motivo = mensagemDoSysnf(d) || 'NFC-e em contingência não autorizada.';
		if (s === 'D') {
			await gravarSituacao(cab, 'D', motivo, d);
			throw new ErroDocumento(422, `NFC-e em contingência denegada pela SEFAZ: ${motivo}`, { situacao: 'D' });
		}
		if (s === 'R') {
			await rejeitarContingencia(cab, motivo);
			throw new ErroDocumento(422, `NFC-e em contingência rejeitada pela SEFAZ: ${motivo}`, { situacao: 'R', erros: d.erros || [] });
		}
		await marcarPendente(cab, `NFC-e em contingência transmitida, aguardando a SEFAZ.${prazo}`, cab.CHAVE_NFE);
		throw new ErroDocumento(504, `A NFC-e em contingência foi entregue ao SysNF e aguarda a SEFAZ. Tente de novo em instantes.${prazo}`, { situacao: 'P', chave_acesso: cab.CHAVE_NFE });
	}

	// ------------------------------------------------------------------ consulta

	/**
	 * Consulta a nota na SEFAZ e atualiza o faturamento: autorizada completa os dados (inclusive nota que ficou T/P), cancelada
	 * marca C, denegada marca D e "não consta" (cStat 217) libera uma emissão que estava T/P. `chave` é opcional: informe a chave
	 * de 44 dígitos só se o faturamento ficou sem ela (resposta perdida) e a nota existe no SysNF.
	 */
	async function consultar(fatur, { chave: chaveInformada, http, env, agora = new Date() } = {}) {
		const cab = await lerCabecalho(fatur);
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		const param = await lerParam(cab.FILIAL);
		const empresa = await lerEmpresa(cab.FILIAL);
		const cnpj = so(empresa.CNPJ);
		const opcoes = { http, env };

		let chave = cab.CHAVE_NFE;
		if (!chave && chaveInformada) {
			if (!chaveValida(chaveInformada)) throw new ErroDocumento(422, 'A chave de acesso deve ter 44 dígitos.');
			if (so(chaveInformada).slice(6, 20) !== cnpj) throw new ErroDocumento(422, 'A chave de acesso informada é de outro emitente.');
			if (int(so(chaveInformada).slice(25, 34)) !== int(cab.NUMERO_NF)) throw new ErroDocumento(422, 'A chave de acesso informada é de outro número de nota.');
			chave = so(chaveInformada);
		}
		if (!chave && DOC.modelo === '65') {
			// o SysNF guarda a NFC-e por número: recupera a chave
			try {
				const r = await requisitar(config, { caminho: `/api/v1/consultar?numero=${int(cab.NUMERO_NF)}&serie=${int(so(cab.SERIE_NUM)) || 1}&cnpj=${cnpj}`, http, env: env || process.env });
				chave = chaveValida(chaveDe(r.dados)) ? chaveDe(r.dados) : '';
			} catch (e) { if (e.status !== 404) throw traduzir(e); }
		}
		if (!chave) throw new ErroDocumento(422, `O faturamento não tem a chave de acesso da ${NOME}. Se a nota existe no SysNF, informe a chave de 44 dígitos.`);

		let r;
		try { r = await consultarNaSefaz(config, chave, cnpj, opcoes); } catch (e) { throw traduzir(e); }
		const contexto = { ambiente: ambienteApi(param.AMBIENTE), agora };
		let situacao = cab.SITUACAO_NFE || 'N';
		let atualizado = false;
		if (r.situacao === 'autorizada' && situacao !== 'A' && situacao !== 'C') {
			await gravarAutorizada(cab, { chave, protocolo: r.protocolo, ambiente: contexto.ambiente, agora });
			await guardarXml(config, cab, chave, opcoes);
			situacao = 'A'; atualizado = true;
		} else if (r.situacao === 'cancelada' && situacao !== 'C') {
			await gravarSituacao(cab, 'C', r.motivo, { chave_acesso: chave });
			situacao = 'C'; atualizado = true;
		} else if (r.situacao === 'denegada' && situacao !== 'D') {
			await gravarSituacao(cab, 'D', r.motivo, { chave_acesso: chave, protocolo: r.protocolo });
			situacao = 'D'; atualizado = true;
		} else if (r.situacao === 'nao_consta' && situacao === 'P' && ehContingencia(cab)) {
			// NFC-e em contingência ainda não transmitida: a SEFAZ não conhece a chave até o envio do XML (transmitirContingencia)
		} else if ((r.situacao === 'nao_consta' || r.situacao === 'rejeitada') && (situacao === 'T' || situacao === 'P')) {
			await liberar(cab, 'R', r.motivo || 'A SEFAZ não recebeu a nota.');
			situacao = 'R'; atualizado = true;
		}
		const textos = { autorizada: `${NOME} AUTORIZADA.`, cancelada: `${NOME} CANCELADA.`, denegada: `${NOME} DENEGADA.`, nao_consta: `A SEFAZ NÃO CONHECE esta chave (a ${NOME} não foi recebida).`, rejeitada: `${NOME} REJEITADA.`, pendente: `${NOME} SEM CONFIRMAÇÃO da SEFAZ até agora.` };
		return {
			situacao, situacao_sefaz: r.situacao, mensagem: textos[r.situacao] || `Situação da ${NOME}: ${r.situacao}.`, atualizado,
			chave_acesso: chave, protocolo: r.protocolo || null, cstat: r.cstat || null, motivo: r.motivo || null,
		};
	}

	// ------------------------------------------------------------------ cancelamento e carta de correção

	/** Cancela a nota autorizada: SITUACAO_NFE passa a C (estorno de estoque e financeiro não faz parte desta rota). */
	async function cancelar(fatur, { justificativa } = {}, { http, env } = {}) {
		const just = justificativaLimpa(justificativa, 255);
		if (just.length < 15) throw new ErroDocumento(422, 'A justificativa do cancelamento deve ter de 15 a 255 caracteres.');
		const cab = await lerCabecalho(fatur);
		if (cab.SITUACAO_NFE === 'C') throw new ErroDocumento(409, `Esta ${NOME} já está cancelada.`, { situacao: 'C' });
		if (cab.SITUACAO_NFE !== 'A') throw new ErroDocumento(409, `Só ${NOME} autorizada pode ser cancelada (situação atual: ${SITUACOES[cab.SITUACAO_NFE] || 'não emitida'}).`, { situacao: cab.SITUACAO_NFE || 'N' });
		if (!cab.CHAVE_NFE) throw new ErroDocumento(422, `A ${NOME} não tem a chave de acesso gravada.`);
		await travaFiscal.exigirNotas(cab.CODIGO, `cancelar a ${NOME}`, (m) => new ErroDocumento(409, m, { situacao: 'A' }));
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		const empresa = await lerEmpresa(cab.FILIAL);

		const pedido = DOC.modelo === '55'
			? { caminho: `/api/v1/nfe/${cab.CHAVE_NFE}/cancelar`, corpo: { justificativa: just } }
			: { caminho: `/api/v1/cancelar/${int(cab.NUMERO_NF)}`, corpo: { justificativa: just, empresa_cnpj: so(empresa.CNPJ), serie: String(int(so(cab.SERIE_NUM)) || 1) } };
		let d;
		try { d = (await requisitar(config, { metodo: 'POST', ...pedido, http, env: env || process.env })).dados; } catch (e) { throw traduzir(e); }
		const s = situacaoDe(d);
		if (s && s !== 'C') throw new ErroDocumento(422, mensagemDoSysnf(d) || `O SysNF não confirmou o cancelamento (situação ${texto(d.situacao || d.status)}).`, { situacao: 'A' });
		await b.emTransacao(null, async (t) => {
			await b.executar(`UPDATE ${PRI()}.cad_nf SET SITUACAO_NFE = 'C', ULT_MOTIVO_NFE = :m WHERE CODIGO = :c`, { m: cortar(just), c: int(cab.CODIGO) }, t);
			const xml = d.xml_cancelamento || d.xml_evento;
			if (texto(xml)) await gravarXml(t, cab.CODIGO, 'XML_PED_CANC', xmlAscii(xml));
		});
		return { situacao: 'C', mensagem: `${NOME} cancelada.`, chave_acesso: cab.CHAVE_NFE, protocolo: protocoloDe(d) || null, fora_do_prazo: !!d.fora_do_prazo };
	}

	/** Carta de correção (só NF-e): evento 110110, de 15 a 1000 caracteres, sequência controlada pelo SysNF. */
	async function corrigir(fatur, { correcao } = {}, { http, env, agora = new Date() } = {}) {
		if (DOC.modelo !== '55') throw new ErroDocumento(422, 'Carta de correção só existe para a NF-e.');
		const texto1 = carta.textoDaCorrecao(correcao);
		const cab = await lerCabecalho(fatur);
		if (cab.SITUACAO_NFE !== 'A') throw new ErroDocumento(409, `Só NF-e autorizada pode receber carta de correção (situação atual: ${SITUACOES[cab.SITUACAO_NFE] || 'não emitida'}).`, { situacao: cab.SITUACAO_NFE || 'N' });
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		const d = await carta.enviarAoSysnf(config, cab.CHAVE_NFE, texto1, { http, env });
		const { sequencia } = d;
		const agoraBr = new Date(agora.getTime() - 3 * 3600000).toISOString();
		await b.emTransacao(null, async (t) => {
			await colunas.atualizar(t, PRI, 'cad_nf', {
				PROTOCOLO_CCE_NFE: Number(so(d.protocolo)) || 0, DATA_CCE_NFE: agoraBr.slice(0, 10), HORA_CCE_NFE: agoraBr.slice(11, 19), SEQ_CCE_NFE: sequencia, MOTIVO_CCE_NFE: cortar(texto1),
			}, { CODIGO: int(cab.CODIGO) });
			if (d.xml) {
				await gravarXml(t, cab.CODIGO, 'XML_CARTA', xmlAscii(d.xml));
				await b.executar(`UPDATE ${PRI()}.xml_fatur SET SEQ_CARTA = :s WHERE FATUR = :f`, { s: sequencia, f: int(cab.CODIGO) }, t);
			}
		});
		return { mensagem: 'Carta de correção registrada.', sequencia, protocolo: d.protocolo || null, chave_acesso: cab.CHAVE_NFE };
	}

	// ------------------------------------------------------------------ DANFE e XML

	async function arquivo(fatur, tipo, { formato, canhoto, http, env } = {}) {
		const cab = await lerCabecalho(fatur);
		if (!['A', 'C'].includes(cab.SITUACAO_NFE) || !cab.CHAVE_NFE) throw new ErroDocumento(409, `Só ${NOME} autorizada ou cancelada tem ${tipo === 'pdf' ? DOC.danfe : 'XML'}.`, { situacao: cab.SITUACAO_NFE || 'N' });
		if (tipo === 'xml') {
			const [x] = await b.consultar(`SELECT XML_NFE FROM ${PRI()}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: int(cab.CODIGO) });
			if (x && texto(x.XML_NFE)) return { buffer: Buffer.from(String(x.XML_NFE), 'utf8'), nome: `${cab.CHAVE_NFE}.xml`, tipo: 'application/xml' };
		}
		const config = await parametros.ler(cab.FILIAL);
		exigirConfiguracao(config, env);
		const query = tipo === 'pdf' && DOC.modelo === '55'
			? `?formato=${formato === 'paisagem' ? 'paisagem' : 'retrato'}&canhoto=${String(canhoto) === '0' ? 0 : 1}` : '';
		let r;
		try { r = await requisitar(config, { caminho: `${DOC.prefixoArquivos}/${cab.CHAVE_NFE}/${tipo}${query}`, binario: true, http, env: env || process.env }); } catch (e) { throw traduzir(e); }
		if (!r.arquivo || !r.arquivo.buffer || !r.arquivo.buffer.length) throw new ErroDocumento(502, `O SysNF não devolveu o ${tipo === 'pdf' ? DOC.danfe : 'XML'}.`);
		if (tipo === 'pdf' && String(r.arquivo.buffer.slice(0, 4)) !== '%PDF') throw new ErroDocumento(502, `O SysNF não devolveu o ${DOC.danfe} em PDF.`);
		return { buffer: r.arquivo.buffer, nome: `${tipo === 'pdf' ? DOC.danfe : 'NFe'}_${cab.CHAVE_NFE}.${tipo}`, tipo: tipo === 'pdf' ? 'application/pdf' : 'application/xml' };
	}

	return {
		modelo: DOC.modelo, chave: DOC.chave, nome: NOME, previa, espelho, emitir, consultar, cancelar, corrigir, transmitirContingencia, horasEmContingencia,
		pdf: (fatur, op, ctx) => arquivo(fatur, 'pdf', { ...(op || {}), ...(ctx || {}) }), xml: (fatur, ctx) => arquivo(fatur, 'xml', ctx || {}),
		// internos expostos para teste
		carregarDados, conferirSituacaoParaEmitir, exigirConfiguracao, consultarNaSefaz,
	};
}

module.exports = { MODELOS, SITUACOES, criar, nfe: criar('55'), nfce: criar('65'), notaDebitoDoFaturamento };
