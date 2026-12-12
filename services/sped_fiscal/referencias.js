const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * SPED Fiscal: referências do bloco 0 (participantes, itens, unidades, naturezas da operação, informações complementares
 * e observações). O Guia só aceita no bloco 0 o que algum registro dos demais blocos cita (0150, 0190, 0200, 0400, 0450 e
 * 0460: "o valor informado deve existir em, pelo menos, um registro dos demais blocos").
 *
 * Interface para os blocos C e D (parte 2b) e H (2c): cada registro que cita um código chama o coletor
 *   ref.participante('C123', 'C100 nota 45')   COD_PART = C (cliente) ou F (fornecedor) + código do cadastro
 *   ref.item('P10', 'UN')                      COD_ITEM = P (produto) ou S (serviço) + código; unidade usada no documento
 *   ref.natureza(7)                            COD_NAT (transação da nota) do C170
 *   ref.informacaoComplementar('1', 'texto')   0450 (C110, D100...)
 *   ref.observacao('2', 'texto')               0460 (C195, D195...)
 * e o bloco 0 é montado depois dos demais, só com o que foi citado.
 *
 * Enquanto os blocos C e D não existem (parte 2a), coletarDoEspelho() lê as referências direto do espelho fiscal do
 * período com as regras de inclusão do desktop (GerarSpedFiscal.pas, GerarArquivosNoBanco: notas que vão para o
 * C100/C500/D100/D500, participantes de spdfc100/spdfd100 e itens do spdfc170). Na 2b ela é trocada pelas chamadas acima.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');

class Referencias {
	constructor() {
		this.participantes = new Map(); // COD_PART -> [origens]
		this.itens = new Map(); // COD_ITEM -> Set(unidades usadas nos documentos)
		this.naturezas = new Set();
		this.infComplementares = new Map(); // COD_INF -> texto
		this.observacoes = new Map(); // COD_OBS -> texto
		this.avisos = [];
	}

	participante(codPart, origem) {
		const c = String(codPart || '').trim().toUpperCase();
		if (!/^[CF]\d+$/.test(c) || /^[CF]0+$/.test(c)) {
			this.avisos.push({ reg: '0150', chave: c || '(vazio)', mensagem: `participante inválido${origem ? ` em ${origem}` : ''}` });
			return null;
		}
		if (!this.participantes.has(c)) this.participantes.set(c, []);
		if (origem && this.participantes.get(c).length < 3) this.participantes.get(c).push(origem);
		return c;
	}

	item(codItem, unidade) {
		const c = String(codItem || '').trim().toUpperCase();
		if (!/^[PS]\d+$/.test(c)) {
			this.avisos.push({ reg: '0200', chave: c || '(vazio)', mensagem: 'item inválido' });
			return null;
		}
		if (!this.itens.has(c)) this.itens.set(c, new Set());
		const u = String(unidade || '').trim().toUpperCase();
		if (u) this.itens.get(c).add(u);
		return c;
	}

	natureza(codigo) {
		const n = Number(codigo);
		if (Number.isInteger(n) && n > 0) this.naturezas.add(n);
	}

	informacaoComplementar(codigo, texto) {
		if (codigo) this.infComplementares.set(String(codigo), texto);
	}

	observacao(codigo, texto) {
		if (codigo) this.observacoes.set(String(codigo), texto);
	}
}

// Modelos de cada registro de documento no escopo da etapa 2 (decisão 1)
const MODELOS_C100 = ['01', '1B', '04', '55', '65'];
const MODELOS_C500 = ['06', '28', '29', '66', '76'];
const MODELOS_D100 = ['07', '08', '8B', '09', '10', '11', '26', '27', '57', '63', '67'];
const MODELOS_D500 = ['21', '22'];
const MODELOS = new Set([...MODELOS_C100, ...MODELOS_C500, ...MODELOS_D100, ...MODELOS_D500]);
const SERIES_AVULSAS = /^89\d$/;
const cfops = (t) => String(t || '').split(/[^0-9.]+/).map((c) => c.replace(/\D/g, '')).filter(Boolean);

/**
 * A nota entra no arquivo? Regras do desktop (GerarArquivosNoBanco, l.5496–5700), sem a omissão silenciosa do modelo
 * 01: aqui ele sai só com a opção notasServico desligada e vira aviso (defeito 20 do levantamento).
 * nota = { MODELO, ORIGEM ('P' própria, 'T' terceiros), ENT_SAI, SITUACAO_NFE, CFOP, SERIE_FISCAL, CHAVE_NFE }
 */
function motivoExclusao(nota, opcoes = {}) {
	const modelo = String(nota.MODELO || '').trim().toUpperCase();
	const lista = cfops(nota.CFOP);
	if (!MODELOS.has(modelo)) return `modelo ${modelo || '(vazio)'} fora do SPED Fiscal`;
	if (modelo === '65' && nota.ENT_SAI === 'E') return 'NFC-e de entrada';
	if (nota.ENT_SAI === 'S' && ['06', '28', '29', '21', '22'].includes(modelo)) return `modelo ${modelo} de saída`;
	if (modelo === '01' && !opcoes.notasServico) return 'modelo 01 (nota de serviço) sem a opção de escriturar notas de serviço';
	// própria não transmitida (SITUACAO_NFE N): o desktop deixa de fora (GerarArquivosNoBanco, "não transmitida")
	const chave = String(nota.CHAVE_NFE || '').replace(/\D/g, '');
	if (nota.SITUACAO_NFE === 'N' && nota.ORIGEM !== 'T' && (['55', '57'].includes(modelo) || chave.length >= 25)) return 'nota própria não transmitida';
	if (!lista.length) return 'nota sem CFOP';
	if (lista.some((c) => c === '1405' || c === '2405')) return 'CFOP 1.405/2.405';
	if (modelo !== '55' && !opcoes.notasServico && lista.some((c) => c === '1933' || c === '2933')) return 'CFOP 1.933/2.933 fora do modelo 55 sem a opção de notas de serviço';
	if (modelo === '55' && lista.some((c) => c === '1353' || c === '2353')) return 'CFOP 1.353/2.353 no modelo 55';
	return null;
}

/** A nota tem C170 (itens)? Entradas (exceto importação própria e avulsas); saídas próprias não (o C176 é da 2b). */
function temItens(nota) {
	const modelo = String(nota.MODELO || '').trim().toUpperCase();
	if (!['01', '1B', '04', '55'].includes(modelo)) return false;
	if (nota.ENT_SAI !== 'E') return false;
	if (SERIES_AVULSAS.test(String(nota.SERIE_FISCAL || '').trim())) return false;
	if (nota.ORIGEM === 'P' && cfops(nota.CFOP).some((c) => c.startsWith('3'))) return false;
	// entrada própria (nota emitida pela empresa) no modelo 55: o desktop só lança os itens com o participante do exterior
	if (nota.ORIGEM === 'P' && modelo === '55' && !nota.PARTICIPANTE_EX) return false;
	return true;
}

/**
 * Série do documento: nas entradas de terceiros dos modelos 55 e 57, a da chave de acesso (posições 23 a 25), como no
 * desktop (GerarArquivosNoBanco); senão a do cadastro da série. É ela que identifica a nota avulsa (séries 890 a 899).
 */
function serieFiscal(nota) {
	const chave = String(nota.CHAVE_NFE || '').replace(/\D/g, '');
	const modelo = String(nota.MODELO || '').trim();
	if (nota.ENT_SAI === 'E' && nota.ORIGEM === 'T' && ['55', '57'].includes(modelo) && chave.length === 44) return chave.slice(22, 25);
	return String(nota.SERIE_CADASTRO ?? nota.SERIE_FISCAL ?? '').trim();
}

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const LOTE = 500;
const lotes = (lista) => Array.from({ length: Math.ceil(lista.length / LOTE) }, (_, i) => lista.slice(i * LOTE, (i + 1) * LOTE));

/**
 * Referências do período lidas do espelho fiscal (só leitura). ctx = { filial, dtIni, dtFin ('AAAA-MM-DD'), opcoes }.
 * Devolve o coletor preenchido e o resumo das notas consideradas e excluídas (com o motivo).
 */
async function coletarDoEspelho(ctx, ref = new Referencias()) {
	const { filial, dtIni, dtFin, opcoes = {} } = ctx;
	const notas = await consultar(`SELECT CN.CODIGO, CN.NUMERO_NF, CN.CLI_FOR, CN.CODIGO_CLI_FOR, CN.SITUACAO_NFE, CN.TRANSACAO, CN.CFOP,
			CN.CHAVE_NFE, S.MODELO, S.ORIGEM, S.SERIE SERIE_CADASTRO, T.ENT_SAI
		FROM ${PRI}.cad_nf_espelho CN
		JOIN ${PRI}.series S ON S.CODIGO = CN.SERIE AND S.FILIAL = CN.FILIAL
		LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = CN.FILIAL AND T.CODIGO = CN.TRANSACAO
		WHERE CN.FILIAL = :filial AND CN.DATA_SAIDA_ENTRADA >= :dtIni AND CN.DATA_SAIDA_ENTRADA <= :dtFin
			AND CN.SITUACAO_NFE <> 'R' AND S.GERAR = 'S' AND IFNULL(CN.ERRO_GRAV, '') <> 'S' AND CN.NUMERO_NF > 0
		ORDER BY CN.DATA_SAIDA_ENTRADA, CN.NUMERO_NF`, { filial, dtIni, dtFin });
	const resumo = { notas: notas.length, consideradas: 0, excluidas: {} };
	const comItens = [];
	for (const n of notas) {
		n.SERIE_FISCAL = serieFiscal(n);
		const motivo = motivoExclusao(n, opcoes);
		if (motivo) {
			resumo.excluidas[motivo] = (resumo.excluidas[motivo] || 0) + 1;
			continue;
		}
		resumo.consideradas++;
		const cancelada = ['C', 'D'].includes(n.SITUACAO_NFE); // cancelada/denegada: sem participante (C100 só com a identificação)
		const modelo = String(n.MODELO || '').trim();
		if (!cancelada && modelo !== '65') ref.participante(`${n.CLI_FOR}${n.CODIGO_CLI_FOR}`, `nota ${n.NUMERO_NF}`);
		if (!cancelada && temItens(n)) comItens.push(n);
	}
	const transacaoDaNota = new Map(comItens.map((n) => [Number(n.CODIGO), n.TRANSACAO]));
	for (const lote of lotes([...transacaoDaNota.keys()])) {
		// unidade do item = a do cadastro do produto (unid_prod pelo ITEM_UNID); a UNIDADE gravada é a do XML do fornecedor
		const produtos = await consultar(`SELECT M.CHAVE_MVTO, M.PRODUTO, IFNULL(NULLIF(TRIM(U.SIGLA), ''), M.UNIDADE) UNIDADE
			FROM ${PRI}.mvto_produtos_espelho M
			LEFT JOIN ${PUB}.unid_prod U ON U.PRODUTO = M.PRODUTO AND U.ITEM = M.ITEM_UNID
			WHERE M.CHAVE_MVTO IN (:notas) AND M.TIPO <> 'ORIGEM' AND M.PRODUTO > 0`, { notas: lote });
		const servicos = await consultar(`SELECT CHAVE_MVTO, SERVICO FROM ${PRI}.mvto_servicos_espelho
			WHERE CHAVE_MVTO IN (:notas) AND SERVICO > 0`, { notas: lote });
		const notasComItem = new Set();
		for (const p of produtos) { ref.item(`P${p.PRODUTO}`, p.UNIDADE); notasComItem.add(Number(p.CHAVE_MVTO)); }
		for (const s of servicos) { ref.item(`S${s.SERVICO}`, 'UN'); notasComItem.add(Number(s.CHAVE_MVTO)); }
		for (const nota of notasComItem) ref.natureza(transacaoDaNota.get(nota));
	}
	// CT-e emitidos pela empresa (D100): tomador
	const ctes = await consultar(`SELECT CT.LIG_ID_TOMADOR, CT.NUMERO_CTE, CT.SITUACAO_CTE
		FROM ${PRI}.cad_cte_espelho CT
		JOIN ${PRI}.series S ON S.CODIGO = CT.LIG_ID_SERIE AND S.FILIAL = CT.LIG_ID_FILIAL
		WHERE CT.LIG_ID_FILIAL = :filial AND CT.DATA_SAIDA_ENTRADA >= :dtIni AND CT.DATA_SAIDA_ENTRADA <= :dtFin
			AND CT.SITUACAO_CTE NOT IN ('R', 'C', 'D') AND S.GERAR = 'S' AND CT.NUMERO_CTE > 0`, { filial, dtIni, dtFin });
	for (const c of ctes) ref.participante(`C${c.LIG_ID_TOMADOR}`, `CT-e ${c.NUMERO_CTE}`);
	resumo.ctes = ctes.length;
	return { ref, resumo };
}

module.exports = { Referencias, coletarDoEspelho, motivoExclusao, temItens, serieFiscal, MODELOS_C100, MODELOS_C500, MODELOS_D100, MODELOS_D500 };
