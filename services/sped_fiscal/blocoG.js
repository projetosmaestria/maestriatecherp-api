const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar, algarismos, cortar } = require('./formatar');
const { serieFiscal } = require('./referencias');

/*
 * SPED Fiscal: bloco G (CIAP, crédito do ICMS do ativo imobilizado), etapa 4a (docs/sped_fiscal/ciap.md). Só leitura.
 *
 * Origem: bens (sped_efd.prod_ciap, só os marcados para creditar) e parcelas/baixas do período (sped_efd.mvto_ciap),
 * as mesmas tabelas do SAX desktop. Guia Prático 3.2.2 (o bloco G é igual desde o 3.1.8):
 *   G110  um por período. SALDO_IN_ICMS = ICMS dos bens em SI; SOM_PARC = parcelas do período; índice = (saídas
 *         tributadas + exportação) ÷ total das saídas, sem as devoluções (indiceParticipacao); ICMS_APROP = SOM_PARC × índice.
 *   G125  um por bem e tipo: IM no mês da entrada, SI nos seguintes. Baixa (BA na última parcela; AT, PE ou OT na saída)
 *         vai num segundo registro, sem valores; na saída sem parcela no mês o SI sai sem NUM_PARC e VL_PARC_PASS.
 *   G130/G140  documento e item: em IM, IA e MC (entrada), em AT (nota de saída) e no SI de bem que ainda não foi em
 *         nenhum SPED transmitido (início da escrituração do CIAP).
 *   E111  o ICMS_APROP entra na apuração com o código de ajuste do parâmetro da empresa (sped_ajuste_ciap).
 * O 0300, o 0305 e o 0600 saem no bloco 0 a partir de ref.bem().
 *
 * Diferenças para o desktop: o índice divide pelo total das saídas (o desktop dividia a exportação pelas tributadas), o
 * crédito vai sozinho para a apuração, a filial é respeitada e o G130 não repete documentos.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const SPED = bancoEmpresa.banco('sped_efd');
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => { const t = v instanceof Date ? v.toISOString().slice(0, 10) : texto(v).slice(0, 10); return /^[1-9]\d{3}-\d{2}-\d{2}$/.test(t) ? t : ''; };

const TIPOS_MOV = {
	SI: 'Saldo inicial', IM: 'Imobilização de bem individual', IA: 'Imobilização em andamento (componente)',
	CI: 'Conclusão de imobilização em andamento', MC: 'Imobilização vinda do ativo circulante', BA: 'Baixa: fim da apropriação',
	AT: 'Alienação ou transferência', PE: 'Perecimento, extravio ou deterioração', OT: 'Outras saídas do imobilizado',
};
const BAIXAS = new Set(['BA', 'AT', 'PE', 'OT']);
const ENTRADAS = new Set(['IM', 'IA', 'MC']);
const MODELOS_G130 = new Set(['01', '1B', '04', '07', '08', '8B', '09', '10', '26', '27', '55', '57']);

/** Parcela do bem: pelo ID do bem ou, nas gravadas pelo desktop (ID_CIAP 0), pelo produto e pela nota. */
const LIGACAO = `(m.ID_CIAP = b.ID OR (m.ID_CIAP = 0 AND m.ID_PRODUTO = b.ID_PRODUTO AND m.ID_NOTA = b.ID_NOTA AND m.NUMERO_NF = b.NUMERO_NF))`;
/** Parcela que já foi num SPED: transmitido pelo SAX Web ou marcado pelo desktop. */
const USADA = '(m.ID_SPED > 0 OR m.ID_GERACAO IS NOT NULL)';
const COD_BEM = "COALESCE(NULLIF(b.COD_BEM, ''), CONCAT('P', b.ID_PRODUTO, '-', b.ID))";
const semTabela = (e) => /doesn't exist|Unknown database|Unknown column|ER_NO_SUCH_TABLE|ER_BAD_DB_ERROR|ER_BAD_FIELD_ERROR/i.test(String(e && e.message));

/* ------------------------------------------------------------------ índice de participação */

const faixa = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
// Finais de CFOP das saídas (5 e 6), as mesmas listas do desktop (ApurarIndiceParticipacaoCIAP)
const SAIDAS = new Set([...faixa(101, 125), ...faixa(251, 258), ...faixa(301, 307), ...faixa(351, 360), ...faixa(401, 405), '451', '551', ...faixa(651, 656), '667', '910', '911', '949']);
const EXPORTACAO = new Set(['7101', '7102', '7105', '7106', '7127', '7251', '7301', '7358', '7501', '7551', '7651', '7654', '7667', '7949']);
const DEVOLUCOES = new Set([...faixa(201, 207), '410', '411', '553', '660', '661', '662']);
const DEV_EXPORTACAO = new Set(['3201', '3202', '3205', '3206', '3207', '3211', '3503', '3553']);
const EXTEMPORANEOS = new Set(['01', '07', '10']);

/**
 * Índice de participação do período a partir dos registros C e D do arquivo (C190, C590, D190 e D590).
 * Tributada = operação com ICMS destacado; as demais ficam só no total e são detalhadas em `classes` para o contador
 * conferir: ST já recolhida (CST 60), suspensas e diferidas (50 e 51), isentas e não tributadas (30, 40 e 41) e outras.
 * As devoluções de venda são abatidas da classe e do total.
 */
function indiceParticipacao(registros) {
	const classes = { tributadas: 0, exportacao: 0, st: 0, diferidas: 0, isentas: 0, outras: 0 };
	let devolucoes = 0;
	let doc = null;
	for (const r of registros || []) {
		if (['C100', 'C500', 'D100', 'D500'].includes(r.REG)) { doc = r; continue; }
		if (!['C190', 'C590', 'D190', 'D590'].includes(r.REG) || !doc || doc._dispensar === true || EXTEMPORANEOS.has(texto(doc.COD_SIT))) continue;
		const cfop = algarismos(r.CFOP);
		const fim = cfop.slice(1);
		const saida = (['5', '6'].includes(cfop[0]) && SAIDAS.has(fim)) || EXPORTACAO.has(cfop);
		const devolucao = (['1', '2'].includes(cfop[0]) && DEVOLUCOES.has(fim)) || DEV_EXPORTACAO.has(cfop);
		if (!saida && !devolucao) continue;
		const cst = texto(r.CST_ICMS).slice(-2);
		let classe = 'outras';
		if (cfop[0] === '7' || cfop[0] === '3') classe = 'exportacao';
		else if (n(r.VL_ICMS) > 0) classe = 'tributadas';
		else if (cst === '60') classe = 'st';
		else if (cst === '50' || cst === '51') classe = 'diferidas';
		else if (['30', '40', '41'].includes(cst)) classe = 'isentas';
		classes[classe] += (devolucao ? -1 : 1) * n(r.VL_OPR);
		if (devolucao) devolucoes += n(r.VL_OPR);
	}
	for (const k of Object.keys(classes)) classes[k] = r2(classes[k]);
	const tributadas = Math.max(0, classes.tributadas);
	const exportacao = Math.max(0, classes.exportacao);
	const total = r2(Object.values(classes).reduce((s, v) => s + Math.max(0, v), 0));
	return { tributadas, exportacao, total, devolucoes: r2(devolucoes), classes, indice: total > 0 ? Math.min(1, arredondar((tributadas + exportacao) / total, 8)) : 0 };
}

/* ------------------------------------------------------------------ leitura */

/** Parcelas e baixas do período dos bens que creditam e quantos bens ativos ainda não têm parcelas. */
async function ler(filial, dtIni, dtFin) {
	try {
		const movimentos = await consultar(`SELECT m.ID, m.DT_MOV, m.TIPO_MOV, m.NUM_PARC, m.VALOR_PARC_ICMS, m.VALOR_DIFAL VALOR_PARC_DIFAL, m.ID_NOTA NOTA_MOV,
				m.NUMERO_NF NUMERO_MOV, m.ID_SPED, m.ID_GERACAO, b.ID ID_CIAP, ${COD_BEM} COD_BEM, b.ID_PRODUTO, b.TOTAL_PARCELAS, b.VALOR_ICMS_TOTAL, b.VALOR_DIFAL, b.ID_NOTA, b.NUMERO_NF,
				b.CHAVE_NFE, b.ID_FORNECEDOR, b.ID_SERIE, b.QUANTIDADE, b.ITEM, b.UNIDADE, b.DATA_EMISSAO, b.DATA_ENTRADA, b.ID_CENTROCUSTO, b.ID_PLANOFINANCEIRO,
				p.DESCRICAO, pf.NOME PLANO, pf.ID_CODIGO_CONTABIL CONTA, cc.CODIGO CENTRO, cc.NOME CENTRO_NOME, cc.DATA_CADASTRO CENTRO_CADASTRO, cc.DATA_ALTERACAO CENTRO_ALTERACAO,
				TRIM(S.SERIE) SERIE_CADASTRO, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO_SERIE,
				EXISTS (SELECT 1 FROM ${SPED}.mvto_ciap u WHERE ${LIGACAO.replace(/\bm\./g, 'u.')} AND ${USADA.replace(/\bm\./g, 'u.')} AND u.DT_MOV < :dtIni) JA_ESCRITURADO
			FROM ${SPED}.mvto_ciap m JOIN ${SPED}.prod_ciap b ON ${LIGACAO}
			LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = b.ID_PRODUTO
			LEFT JOIN ${PRI}.plano_financeiro pf ON pf.CODIGO = b.ID_PLANOFINANCEIRO
			LEFT JOIN ${PRI}.centro_custo cc ON cc.CODIGO = b.ID_CENTROCUSTO
			LEFT JOIN ${PRI}.series S ON S.CODIGO = b.ID_SERIE AND S.FILIAL = b.FILIAL
			WHERE b.FILIAL = :filial AND b.CREDITAR_ICMS = 'S' AND m.DT_MOV BETWEEN :dtIni AND :dtFin ORDER BY b.ID, m.DT_MOV, m.ID`, { filial, dtIni, dtFin });
		const [sem] = await consultar(`SELECT COUNT(*) n FROM ${SPED}.prod_ciap b WHERE b.FILIAL = :filial AND b.CREDITAR_ICMS = 'S'
			AND NOT EXISTS (SELECT 1 FROM ${SPED}.mvto_ciap m WHERE ${LIGACAO})`, { filial });
		const codigos = [...new Set(movimentos.flatMap((m) => [n(m.ID_NOTA), m.TIPO_MOV === 'AT' ? n(m.NOTA_MOV) : 0]).filter((c) => c > 0))];
		const notas = codigos.length ? await consultar(`SELECT N.CODIGO, N.NUMERO_NF, N.CHAVE_NFE, N.CLI_FOR, N.CODIGO_CLI_FOR, N.DATA_EMISSAO, S.ORIGEM, TRIM(S.SERIE) SERIE_CADASTRO,
				IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO, T.ENT_SAI
			FROM ${PRI}.cad_nf N JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
			LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO WHERE N.FILIAL = :filial AND N.CODIGO IN (:codigos)`, { filial, codigos }) : [];
		const itens = codigos.length ? await consultar(`SELECT M.CHAVE_MVTO, M.ITEM, M.PRODUTO, M.QUANTIDADE, IFNULL(NULLIF(TRIM(U.SIGLA), ''), M.UNIDADE) UNIDADE
			FROM ${PRI}.mvto_produtos M LEFT JOIN ${PUB}.unid_prod U ON U.PRODUTO = M.PRODUTO AND U.ITEM = M.ITEM_UNID
			WHERE M.CHAVE_MVTO IN (:codigos) AND M.TIPO = 'F'`, { codigos }) : [];
		return { movimentos, notas, itens, semParcelas: n(sem && sem.n) };
	} catch (e) {
		if (!semTabela(e)) throw e;
		return { movimentos: [], notas: [], itens: [], semParcelas: 0 }; // base sem o CIAP (ou sem o script_ciap.sql)
	}
}

/* ------------------------------------------------------------------ montagem */

/** Documento da nota (G130) e o item (G140); null com o problema em `bloqueios`. */
function documento(m, dados, ref, bloqueios, venda) {
	const bem = m.COD_BEM;
	const falta = (mensagem) => { bloqueios.push({ reg: 'G130', chave: `bem ${bem} (${texto(m.DESCRICAO)})`, mensagem }); return null; };
	const codigo = n(venda ? m.NOTA_MOV : m.ID_NOTA);
	const nota = codigo > 0 ? (dados.notas || []).find((x) => n(x.CODIGO) === codigo) : null;
	if (venda && !nota) return falta('Baixa do CIAP por alienação sem a nota fiscal de saída: informe a nota na baixa do bem.');
	const chave = algarismos(nota ? nota.CHAVE_NFE : m.CHAVE_NFE);
	const modelo = texto(nota ? nota.MODELO : (chave.length === 44 ? chave.slice(20, 22) : m.MODELO_SERIE)).toUpperCase();
	const participante = nota ? `${nota.CLI_FOR === 'C' ? 'C' : 'F'}${n(nota.CODIGO_CLI_FOR)}` : `F${n(m.ID_FORNECEDOR)}`;
	const numero = n(nota ? nota.NUMERO_NF : m.NUMERO_NF);
	const data = isoData(nota ? nota.DATA_EMISSAO : m.DATA_EMISSAO);
	if (!nota && !n(m.ID_FORNECEDOR)) return falta('Bem do CIAP sem o fornecedor da nota de compra.');
	if (!numero || !data) return falta('Bem do CIAP sem o número ou a data da nota de compra.');
	if (!MODELOS_G130.has(modelo)) return falta(`Nota do bem com modelo ${modelo || '(vazio)'}, que o bloco G não aceita.`);
	const codItem = `P${n(m.ID_PRODUTO)}`;
	const item = (dados.itens || []).find((i) => n(i.CHAVE_MVTO) === codigo && n(i.PRODUTO) === n(m.ID_PRODUTO) && (venda || !n(m.ITEM) || n(i.ITEM) === n(m.ITEM)));
	if (venda && !item) return falta('O produto do bem não está na nota de saída informada na baixa.');
	const unidade = cortar(texto(item ? item.UNIDADE : m.UNIDADE).toUpperCase(), 6) || 'UN';
	ref.participante(participante, `G130 bem ${bem}`);
	ref.item(codItem, unidade);
	const serie = nota ? serieFiscal({ ...nota, MODELO: modelo }) : (chave.length === 44 ? chave.slice(22, 25) : texto(m.SERIE_CADASTRO));
	return [{
		REG: 'G130', IND_EMIT: nota && nota.ORIGEM === 'P' ? '0' : '1', COD_PART: participante, COD_MOD: modelo, SERIE: cortar(serie, 3), NUM_DOC: numero,
		CHV_NFE_CTE: ['55', '57'].includes(modelo) ? chave : '', DT_DOC: data, NUM_DA: '',
	}, {
		REG: 'G140', NUM_ITEM: n(item ? item.ITEM : m.ITEM) || 1, COD_ITEM: codItem, QTDE: n(venda ? item.QUANTIDADE : (m.QUANTIDADE || (item && item.QUANTIDADE))), UNID: unidade,
		VL_ICMS_OP_APLICADO: venda ? 0 : r2(m.VALOR_ICMS_TOTAL), VL_ICMS_ST_APLICADO: 0, VL_ICMS_FRT_APLICADO: 0, VL_ICMS_DIF_APLICADO: venda ? 0 : r2(m.VALOR_DIFAL),
	}];
}

/**
 * Bloco G (sem G001/G990). ctx = { filial, dtIni, dtFin, ufPropria, empresa, opcoes, parametros, ciap (testes: o de ler()) }.
 * Devolve { registros, avisos, bloqueios, ajuste (E111 { codigo, descricao, valor } ou null), resumo (ou null) }.
 */
async function montar(ctx, ref, registrosCD) {
	const { filial, dtIni, dtFin, ufPropria, empresa = {}, opcoes = {}, parametros = {} } = ctx;
	const vazio = { registros: [], avisos: [], bloqueios: [], ajuste: null, resumo: null };
	if (opcoes.gerarCiap === false) return vazio;
	const dados = ctx.ciap || await ler(filial, dtIni, dtFin);
	const avisos = [];
	const bloqueios = [];
	if (dados.semParcelas) avisos.push({ reg: 'G125', chave: '', mensagem: `${dados.semParcelas} bem(ns) do CIAP com crédito ativado e sem parcelas geradas ficaram de fora: gere as parcelas em SPED > CIAP` });
	if (!dados.movimentos.length) return { ...vazio, avisos };

	const porBem = new Map();
	for (const m of dados.movimentos) {
		if (!porBem.has(n(m.ID_CIAP))) porBem.set(n(m.ID_CIAP), []);
		porBem.get(n(m.ID_CIAP)).push({ ...m, TIPO_MOV: texto(m.TIPO_MOV).toUpperCase(), DT_MOV: isoData(m.DT_MOV) });
	}
	const linhas = [];
	const parcelas = [];
	const saidas = []; // baixas gravadas, marcadas como usadas ao transmitir
	let saldoInicial = 0;
	let somaParcelas = 0;
	for (const [idBem, movs] of porBem) {
		const b = movs[0];
		const rotulo = `bem ${b.COD_BEM} (${texto(b.DESCRICAO)})`;
		const entrada = isoData(b.DATA_ENTRADA) || isoData(b.DATA_EMISSAO);
		const principais = movs.filter((m) => !BAIXAS.has(m.TIPO_MOV));
		const baixas = movs.filter((m) => BAIXAS.has(m.TIPO_MOV));
		if (principais.length > 1) bloqueios.push({ reg: 'G125', chave: rotulo, mensagem: 'Bem do CIAP com mais de uma parcela no mesmo mês: corrija as parcelas em SPED > CIAP.' });
		if (baixas.length > 1) bloqueios.push({ reg: 'G125', chave: rotulo, mensagem: 'Bem do CIAP com mais de uma baixa no mesmo mês: corrija em SPED > CIAP.' });
		const totalBem = r2(n(b.VALOR_ICMS_TOTAL) + n(b.VALOR_DIFAL));
		if (totalBem <= 0) bloqueios.push({ reg: 'G125', chave: rotulo, mensagem: 'Bem do CIAP sem valor de ICMS: informe o valor ou desative o crédito.' });

		const p = principais[0] || null;
		// O desktop gravava SI também no mês da compra
		const entrouNoMes = entrada >= dtIni && entrada <= dtFin;
		let tipo = p ? p.TIPO_MOV : (entrouNoMes ? 'IM' : 'SI');
		if (tipo === 'SI' && entrouNoMes) tipo = 'IM';
		const valor = p ? r2(n(p.VALOR_PARC_ICMS) + n(p.VALOR_PARC_DIFAL)) : 0;
		const comParcela = valor > 0 && n(p && p.NUM_PARC) > 0;
		linhas.push({
			REG: 'G125', COD_IND_BEM: b.COD_BEM, DT_MOV: tipo === 'SI' ? dtIni : (entrouNoMes ? entrada : p.DT_MOV), TIPO_MOV: tipo,
			VL_IMOB_ICMS_OP: r2(b.VALOR_ICMS_TOTAL), VL_IMOB_ICMS_ST: 0, VL_IMOB_ICMS_FRT: 0, VL_IMOB_ICMS_DIF: r2(b.VALOR_DIFAL),
			NUM_PARC: comParcela ? n(p.NUM_PARC) : '', VL_PARC_PASS: comParcela ? valor : '',
		});
		if (tipo === 'SI') saldoInicial += totalBem;
		if (comParcela) {
			somaParcelas += valor;
			parcelas.push({ id: n(p.ID), ciap: idBem, bem: b.COD_BEM, numero: n(p.NUM_PARC), valor });
			if (valor > totalBem / (n(b.TOTAL_PARCELAS) || 48) + 0.000001) {
				avisos.push({ reg: 'G125', chave: rotulo, mensagem: `a parcela ${n(p.NUM_PARC)} passa do total do ICMS dividido pelo número de parcelas (centavos da divisão): se o validador recusar, diminua a parcela em SPED > CIAP` });
			}
		}
		if (ENTRADAS.has(tipo) || (tipo === 'SI' && !n(b.JA_ESCRITURADO))) {
			const doc = documento(b, dados, ref, bloqueios, false);
			if (doc) linhas.push(...doc);
		}
		const baixa = baixas[0] || (comParcela && n(p.NUM_PARC) >= n(b.TOTAL_PARCELAS) ? { ...b, TIPO_MOV: 'BA', DT_MOV: dtFin } : null);
		if (baixa) {
			if (baixas[0]) saidas.push({ id: n(baixa.ID), ciap: idBem, bem: b.COD_BEM, tipo: baixa.TIPO_MOV });
			linhas.push({ REG: 'G125', COD_IND_BEM: b.COD_BEM, DT_MOV: baixa.DT_MOV, TIPO_MOV: baixa.TIPO_MOV, VL_IMOB_ICMS_OP: '', VL_IMOB_ICMS_ST: '', VL_IMOB_ICMS_FRT: '', VL_IMOB_ICMS_DIF: '', NUM_PARC: '', VL_PARC_PASS: '' });
			if (baixa.TIPO_MOV === 'AT') {
				const doc = documento(baixa, dados, ref, bloqueios, true);
				if (doc) linhas.push(...doc);
			}
		}
		if (!n(b.CENTRO)) bloqueios.push({ reg: '0305', chave: rotulo, mensagem: 'Bem do CIAP sem centro de custo: informe em SPED > CIAP.' });
		if (!n(b.CONTA)) bloqueios.push({ reg: '0300', chave: rotulo, mensagem: 'Bem do CIAP sem conta contábil: escolha um plano financeiro ligado a uma conta do plano contábil.' });
		ref.conta(b.CONTA);
		ref.bem({
			codigo: b.COD_BEM, componente: tipo === 'IA', descricao: texto(b.DESCRICAO), conta: n(b.CONTA), parcelas: n(b.TOTAL_PARCELAS) || 48,
			centro: n(b.CENTRO), centroNome: texto(b.CENTRO_NOME), centroData: isoData(b.CENTRO_ALTERACAO) || isoData(b.CENTRO_CADASTRO),
		});
	}
	const ind = indiceParticipacao(registrosCD);
	somaParcelas = r2(somaParcelas);
	const apropriado = r2(somaParcelas * ind.indice);
	const g110 = {
		REG: 'G110', DT_INI: dtIni, DT_FIN: dtFin, SALDO_IN_ICMS: r2(saldoInicial), SOM_PARC: somaParcelas, VL_TRIB_EXP: r2(ind.tributadas + ind.exportacao),
		VL_TOTAL: ind.total, IND_PER_SAI: ind.indice, ICMS_APROP: apropriado, SOM_ICMS_OC: 0,
	};
	if (['S', 'SE'].includes(texto(empresa.REGIME_TRIBUT).toUpperCase())) avisos.push({ reg: 'G110', chave: '', mensagem: 'empresa do Simples Nacional com bens no CIAP: confira com o contador se há direito ao crédito' });
	if (!ind.indice && somaParcelas) avisos.push({ reg: 'G110', chave: '', mensagem: 'não há saídas tributadas ou de exportação no período: o crédito do CIAP ficou zerado' });
	const foraDoIndice = r2(Math.max(0, ind.classes.st) + Math.max(0, ind.classes.diferidas) + Math.max(0, ind.classes.outras));
	if (foraDoIndice > 0 && somaParcelas) avisos.push({ reg: 'G110', chave: '', mensagem: 'há saídas com ST já recolhida, suspensão, diferimento ou outras sem ICMS, contadas só no total do índice do CIAP: confira a regra da sua UF' });

	const codigo = texto(parametros.ajusteCiap).toUpperCase();
	let ajuste = null;
	if (apropriado > 0) {
		if (!codigo) bloqueios.push({ reg: 'E111', chave: 'CIAP', mensagem: 'Falta o código do ajuste do crédito do CIAP: informe em Empresas > Parâmetros da empresa > Contábil: SPED Fiscal.' });
		else if (codigo.slice(2, 4) !== '02') bloqueios.push({ reg: 'E111', chave: codigo, mensagem: `O código ${codigo} do crédito do CIAP não é de "outros créditos" da apuração do ICMS (${ufPropria || 'UF'} + 02 + 4 algarismos): corrija nos parâmetros da empresa.` });
		else ajuste = { codigo, descricao: 'CREDITO DO ATIVO IMOBILIZADO (CIAP)', valor: apropriado };
		if (codigo && (opcoes.ajustesApuracao || []).some((a) => texto(a.codigo).toUpperCase() === codigo)) {
			avisos.push({ reg: 'E111', chave: codigo, mensagem: `o ajuste ${codigo} do CIAP também foi digitado nos ajustes da apuração: o crédito pode estar em dobro` });
		}
	}
	return {
		registros: [g110, ...linhas], avisos, bloqueios, ajuste,
		resumo: {
			bens: porBem.size, saldoInicial: g110.SALDO_IN_ICMS, somaParcelas, tributadas: ind.tributadas, exportacao: ind.exportacao, total: ind.total,
			devolucoes: ind.devolucoes, classes: ind.classes, indice: ind.indice, apropriado, codigoAjuste: ajuste ? codigo : null, parcelas, baixas: saidas,
		},
	};
}

/**
 * Marca as parcelas do arquivo transmitido como usadas (decisão 8) e guarda nelas o índice e os totais do mês. As parcelas
 * são as listadas no resumo da geração; a que foi refeita depois é achada pelo bem e pelo número. Devolve quantas marcou.
 */
async function marcarUsadas(idGeracao, ciap, transaction) {
	const lista = (ciap && ciap.parcelas) || [];
	for (const p of lista) {
		await principal.query(`UPDATE ${SPED}.mvto_ciap SET ID_GERACAO = :geracao, TOTAL_SAIDAS_TRIBUTADAS = :tributadas, TOTAL_SAIDAS_EXPORTACAO = :exportacao,
			TOTAL_SAIDAS = :total, INDICE_CIAP = :indice, ID_CIAP = :ciap
			WHERE (ID = :id AND ID_CIAP IN (0, :ciap)) OR (ID_CIAP = :ciap AND NUM_PARC = :numero AND TIPO_MOV NOT IN ('BA', 'AT', 'PE', 'OT'))`, {
			replacements: { geracao: Number(idGeracao), tributadas: n(ciap.tributadas), exportacao: n(ciap.exportacao), total: n(ciap.total), indice: n(ciap.indice), id: n(p.id), ciap: n(p.ciap), numero: n(p.numero) },
			type: QueryTypes.UPDATE, transaction,
		});
	}
	for (const b of (ciap && ciap.baixas) || []) {
		await principal.query(`UPDATE ${SPED}.mvto_ciap SET ID_GERACAO = :geracao, ID_CIAP = :ciap WHERE ID = :id AND ID_CIAP IN (0, :ciap) AND TIPO_MOV = :tipo`, {
			replacements: { geracao: Number(idGeracao), id: n(b.id), ciap: n(b.ciap), tipo: b.tipo }, type: QueryTypes.UPDATE, transaction,
		});
	}
	return lista.length;
}

module.exports = { montar, ler, indiceParticipacao, marcarUsadas, TIPOS_MOV, BAIXAS, ENTRADAS, LIGACAO, USADA, COD_BEM, semTabela };
