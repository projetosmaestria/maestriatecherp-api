const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const envios = require('./cordilheira/envios');
const { banco } = require('../../utils/banco_empresa');

/*
 * Contábil > Lotes contábeis > Recalcular o lote. Duas etapas, as duas na transação de quem chama (a transação, a
 * auditoria e a rota ficam com quem chama):
 *   - calcularRecalculo(idLote, { transaction }): SÓ O CÁLCULO, sem gravar nada (serve também para simular);
 *   - aplicarRecalculo(calculo, { transaction }): grava o resultado como o desktop corrigido (commit c490c7f8c do
 *     newsax, ppReGerarLoteContabilClick) — ver o comentário da função.
 *
 * Porte do SAX desktop (somente leitura, ISO-8859-1):
 *   - CONTABIL/forms_consulta/u_consultaLoteContabil.pas, ppReGerarLoteContabilClick: lista os CHAVE_MVTO do lote, busca
 *     os títulos (R/I: locacao_ct_receb + ordens_locacao_parcelas + ct_receb + contas_mvtos; P: contrato_adm_ct_pagar +
 *     ordens_contrato_adm + ct_pagar + contas_mvtos), apaga as baixas parciais dos títulos parciais e chama a rotina
 *     de baixa de cada título; depois troca os lançamentos do lote e grava as baixas parciais;
 *   - CONTABIL/data_module/u_dm_loteContabil.pas (+ .dfm: qryBaixaReceb, qryMvtoGerados, qryParcial,
 *     qryMvtoRepasseGerados, cdsAuxDeb, cdsAuxMvtoBaixa): ImobiliariaBAIXA_RECEBER_NOVO, ImobiliariaBAIXA_PAGAR_NOVO
 *     (com ValorIMPOSTO_PF, ValorTaxaAdmDoTipoLancamento, BuscarValorTaxaAdm, AtualizarLigacao,
 *     BuscaValorRepasseExtraSubtrair e BuscaValorExtraSubtrair), ImobiliariaBAIXAJurosMultasDescontos,
 *     AdicionarDEBITOS, HistoricoPadrao e TotalizarAuxDebitos;
 *   - CONTABIL/entidade/uIntegraContab.pas (TIntegracaoContab.Create: contabil_parametros e contabil_param_imobiliaria
 *     da empresa do título) e _Shared/Funcoes.pas (BuscaTroca).
 * As buscas em plano_contabil que só preenchem nome/máscara/código relacional da conta (campos do cdsAuxDeb que não
 * são gravados) e o COD_HP não foram portadas: não mudam o que é gravado. As junções INNER com plano_contabil que
 * decidem se a conta movimento existe foram mantidas.
 *
 * calcularRecalculo(idLote, { transaction }) devolve
 *   { lote, titulos, lancamentos, baixasParciais, baixasRemover, efeitos, total, avisos }
 *   - lancamentos: o que o desktop grava em contabil_lote_mvto (DEB_CRE 'D', STATUS 'A', DOCUMENTO '' e LOTE_EXPORTACAO
 *     no padrão), na ordem do desktop;
 *   - baixasParciais: o que o desktop grava em contabil_mvto_baixa (LIG_ID_LOTE = o lote);
 *   - baixasRemover: { lig_codigo_ct_receb } — o desktop apaga TODAS as linhas de contabil_mvto_baixa do título
 *     (de qualquer lote) antes de recalcular um título com baixa parcial (locacao_ct_receb.BAIXA_PARCIAL ou
 *     ct_receb.PARCIAL = 'S'). Só R/I; ver correção 2;
 *   - efeitos: UPDATEs que a rotina do desktop faz no meio do cálculo, na ordem, para aplicar na mesma transação:
 *       vincular_prenota (contrato_adm_ct_pagar.LIG_ID_PRENOTA do título, PAGAR_NOVO) e
 *       ligar_taxa_adm (mvto_contrato_adm.LIG_ID_CONTROLE/PERC_TAXA_ADM da taxa, AtualizarLigacao);
 *     o cálculo já enxerga esses efeitos (e as baixas parciais apagadas/criadas) como se estivessem gravados;
 *   - total: soma dos lançamentos (o desktop grava em contabil_lote.TOTAL_LOTE; também acrescenta
 *     ' Recalculado em dd/mm/aaaa' ao HISTORICO e põe DATA_ALTERACAO = hoje);
 *   - avisos: [{ codigo, mensagem, titulo? }] — o que o desktop mostrava em mensagem ou só gravava no log.
 * Ou lança ErroRecalculo(tipo): 'invalido' | 'nao_encontrado' | 'manual' | 'sem_lancamentos' | 'encerrado'.
 *
 * Bloqueios (não existem no desktop, salvo o do lote manual): lote manual (MODULO M ou D); módulo fora de R/I/P (o
 * desktop montava SQL vazio); lote encerrado (STATUS E) ou com lançamento encerrado; competência encerrada
 * (contabil_competencia da FILIAL do lote, STATUS E) no período do lote, no de algum lançamento atual ou no de algum
 * lançamento recalculado (os lançamentos levam a competência do título, que pode ser outra); lote sem lançamentos
 * (o desktop avisava e apagava os lotes vazios); competência do título fora do formato MM/AAAA (o desktop parava com
 * erro de conversão no meio, depois de já ter apagado baixas parciais).
 *
 * Correções em relação ao desktop (de propósito):
 *   1. Lote com vários títulos: as rotinas de baixa do desktop esvaziam cdsAuxDeb e cdsAuxMvtoBaixa no início de cada
 *      título, então o recálculo do desktop gravava só os lançamentos do ÚLTIMO título e apagava os dos outros. Aqui
 *      os títulos se somam (como na geração original por retorno bancário e por agrupamento). Título repetido na
 *      consulta (mais de uma ligação ou mais de uma baixa) é calculado uma vez, com a última linha (a de maior código
 *      de baixa), que era a que sobrava no desktop.
 *   2. Baixas parciais no módulo P: o desktop apagava contabil_mvto_baixa WHERE LIG_CODIGO_CT_RECEB = código do
 *      CONTAS A PAGAR (apagava baixas de um recebimento qualquer com o mesmo número). PAGAR_NOVO nunca grava
 *      contabil_mvto_baixa (só esvazia cdsAuxMvtoBaixa), então no P não há nada a apagar nem a gravar.
 *   3. Baixas parciais de títulos do mesmo lote: o desktop apagava as do título antes de calcular e só gravava as
 *      novas no fim, então um título calculado depois não via as baixas recalculadas dos anteriores. Aqui cada título
 *      vê as baixas novas dos títulos já calculados (como na geração original, que grava título a título).
 *   4. PAGAR_NOVO liberava a consulta da pré-nota dentro do laço (FreeAndNil) e parava com erro de acesso quando os
 *      movimentos tinham uma segunda troca de pré-nota; aqui segue calculando (aviso 'prenota_varias').
 *   5. Título de recebimento sem movimento de locação (qryBaixaReceb vazio): o desktop usava juros/multa/desconto não
 *      inicializados (lixo de memória) no lançamento de juros; aqui não há lançamento de juros (aviso).
 *   6. Arrays de extras (TServicoExtra/TValorExtra 1..10): sem o limite de 10 extras por título.
 *   7. Repasse (P) com líquido negativo num movimento (extras do proprietário e tributos da NFS-e maiores que o líquido
 *      daquele movimento): o desktop descartava a diferença e o lote ficava maior que o pagamento (os usuários
 *      acertavam o lote à mão); aqui o negativo é descontado do líquido dos movimentos seguintes do mesmo título.
 *      Conferido na cópia da Ingá: os lotes acertados à mão batem centavo a centavo com esta regra.
 *
 * Aviso que o desktop não dava: 'encargos_divergentes' (R/I) quando valor + juros + multa + acréscimo - desconto do
 * título não fecha com o valor pago (ex.: multa preenchida que o banco não cobrou) — o lançamento na conta da baixa
 * sai pela soma, como no desktop, e não pelo valor pago.
 *
 * Reproduzido de propósito (para ficar igual ao que o desktop grava e lê): TIPO_LANCAMENTO de contabil_mvto_baixa
 * cortado em 1 letra (cdsAuxMvtoBaixa Size 1: 'EX' vira 'E', 'FT' vira 'F' — por isso a baixa parcial de EX/FT nunca é
 * reencontrada); xVALOR que sobra de um extra/faturamento anterior no faturamento de loja seguinte; os dois
 * lançamentos do aluguel repetidos quando há mais de uma parcela P/R no mesmo movimento; HistoricoPadrao com ' ' na
 * frente quando o histórico padrão não imprime descrição; 2º lançamento do extra que nunca acontece (código morto).
 *
 * Valores: o desktop calcula em Double/Currency; aqui tudo em centavos inteiros (os valores lidos são decimal(10,2)
 * e as contas são só somas e subtrações). Pode divergir: (a) comparação de igualdade que no Double dava diferente por
 * resíduo (ex.: 0.1 + 0.2 <> 0.3), (b) lançamento de resíduo positivo minúsculo (ex.: 1e-12) que o desktop gravava
 * como 0,00 e aqui não é gerado, (c) taxa de administração recalculada (RoundTo com arredondamento bancário e
 * tolerância Abs <= 0,02 em ponto flutuante) — aqui arredondamento a centavo e tolerância de 2 centavos.
 *
 * Ordem das consultas sem ORDER BY no desktop (decide a alocação dos valores): qryBaixaReceb na ordem da chave de
 * locacao_ct_receb; qryMvtoGerados na ordem do índice (LIG_ID_LOCACAO, TIPO_LANCAMENTO) que o MySQL usa, ou seja pelo
 * índice do enum TIPO_LANCAMENTO (P, E, F, D, R, O, X, IR, EX, FT) e depois ID_CONTROLE; primeira linha de
 * contas_mvtos, locacao_contab_contas, contabil_mvto_baixa e históricos pela chave primária.
 */

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'manual' | 'sem_lancamentos' | 'encerrado'. */
class ErroRecalculo extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.name = 'ErroRecalculo';
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

// ---------------------------------------------------------------------------------------------------- utilitários

/** AsInteger do Delphi: nulo, vazio ou texto vira 0. */
const int = (v) => {
	const n = parseInt(v, 10);
	return Number.isFinite(n) ? n : 0;
};
/** AsFloat em centavos (os valores lidos são decimal(10,2)). */
const cent = (v) => (v === null || v === undefined || v === '' ? 0 : Math.round(Number(v) * 100) || 0);
const reais = (c) => Math.round(c) / 100;
/** AsString: blob (ct_receb.HISTORICO) vem como Buffer — UTF-8 se válido, senão Latin-1. */
function texto(v) {
	if (v === null || v === undefined) return '';
	if (Buffer.isBuffer(v)) {
		const utf8 = v.toString('utf8');
		return utf8.includes('�') ? v.toString('latin1') : utf8;
	}
	return String(v);
}
/** BuscaTroca (_Shared/Funcoes.pas): troca todas as ocorrências, sem diferenciar nada. */
const buscaTroca = (txt, busca, troca) => String(txt).split(busca).join(troca);
const ORDEM_LOCACAO = (txt) => buscaTroca(txt, 'Ordem', 'Ordem Locação');
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const mesAno = (mes, ano) => `${String(mes).padStart(2, '0')}/${ano}`;
const TIPOS_REPASSE = ['RA', 'RF', 'RFF', 'RE', 'REE', 'RR', 'RRR'];

/** Estado de um recálculo. Os nomes dos bancos são lidos aqui, a cada chamada, na empresa da requisição em andamento. */
function criarContexto(transaction) {
	return {
		transaction,
		FIN: String(banco('financeiro')),
		PUB: String(banco('publico')),
		cache: new Map(),
		// contabil_mvto_baixa como o cálculo deve enxergar: sem as linhas dos títulos já "apagados" e com as novas
		baixas: { removidos: new Set(), novas: [] },
		taxas: new Map(), // mvto_contrato_adm.ID_CONTROLE (taxa TA) -> LIG_ID_CONTROLE ligado por AtualizarLigacao
		prenotas: new Map(), // ct_pagar.CODIGO -> LIG_ID_PRENOTA gravado no meio do cálculo
		lancamentos: [],
		baixasParciais: [],
		baixasRemover: [],
		efeitos: [],
		avisos: [],
		titulo: null,
	};
}

const consultar = (ctx, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: ctx.transaction });

function emCache(ctx, chave, criar) {
	if (!ctx.cache.has(chave)) ctx.cache.set(chave, criar());
	return ctx.cache.get(chave);
}

function avisar(ctx, codigo, mensagem) {
	const aviso = { codigo, mensagem };
	if (ctx.titulo) aviso.titulo = ctx.titulo.codigo;
	ctx.avisos.push(aviso);
}

// ------------------------------------------------------------------------------------- parâmetros e consultas fixas

/** TIntegracaoContab.Create(filial): contas e históricos de contabil_parametros e contabil_param_imobiliaria. */
function integracao(ctx, filial) {
	return emCache(ctx, `integracao:${filial}`, async () => {
		const [p = {}] = await consultar(ctx, `SELECT ID_CONTA_JUROS_PAGOS, ID_CONTA_MULTAS_PAGOS, ID_CONTA_DESCONTOS_RECEBIDOS,
			ID_CONTA_JUROS_RECEBIDOS, ID_CONTA_MULTAS_RECEBIDOS, ID_CONTA_ACRESCIMOS_RECEBIDOS, ID_CONTA_DESCONTOS_CONCEDIDOS,
			ID_CONTA_JUROS_RECEBIDOS_DEBITO, ID_CONTA_MULTAS_RECEBIDOS_DEBITO, ID_CONTA_ACRESCIMOS_RECEBIDOS_DEBITO,
			ID_CONTA_DESCONTOS_CONCEDIDOS_DEBITO, ID_CONTA_JUROS_PAGOS_DEBITO, ID_CONTA_MULTAS_PAGOS_DEBITO,
			ID_CONTA_DESCONTOS_RECEBIDOS_DEBITO, ID_CONTA_NFSE_IRRF_DEBITO, ID_CONTA_NFSE_IRRF_CREDITO, ID_CONTA_NFSE_PIS_DEBITO,
			ID_CONTA_NFSE_PIS_CREDITO, ID_CONTA_NFSE_COFINS_DEBITO, ID_CONTA_NFSE_COFINS_CREDITO, ID_CONTA_NFSE_CSLL_DEBITO,
			ID_CONTA_NFSE_CSLL_CREDITO, ID_HISTO_JUROS_PAGOS, ID_HISTO_MULTAS_PAGOS, ID_HISTO_DESCONTOS_RECEBIDOS,
			ID_HISTO_JUROS_RECEBIDOS, ID_HISTO_MULTAS_RECEBIDOS, ID_HISTO_ACRESCIMOS_RECEBIDOS, ID_HISTO_DESCONTOS_CONCEDIDOS,
			ID_HISTO_NFSE_IRRF, ID_HISTO_NFSE_PIS, ID_HISTO_NFSE_COFINS, ID_HISTO_NFSE_CSLL
			FROM contabil_parametros WHERE FILIAL = :filial ORDER BY ID LIMIT 1`, { filial });
		const [i = {}] = await consultar(ctx, `SELECT ID_RECEB_ALUGUEL_LOJA_PROP_DEBITO, ID_RECEB_ALUGUEL_LOJA_PROP_CREDITO,
			ID_RECEB_ALUGUEL_LOJA_ADM_DEBITO, ID_REPASSE_ALUGUEL_LOJA_ADM_DEBITO, ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO,
			ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO, ID_REPASSE_BRUTO_DEBITO, ID_REPASSE_BRUTO_CREDITO, IMOBILIARIA_COD_IRRF,
			IMOBILIARIA_REPASSE_BRUTO, IMOBILIARIA_COD_REPASSE, ID_RESSPERATA_DEBITO_PROPRIA, ID_RESSPERATA_CREDITO_PROPRIA,
			ID_FATURLOJA_DEBITO, ID_FATLOJA_CREDITO_REPASSAR_NAO
			FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL = :filial ORDER BY ID LIMIT 1`, { filial });
		// Nomes das propriedades de TIntegracaoContab
		return {
			JurosPagos: int(p.ID_CONTA_JUROS_PAGOS),
			MultasPagos: int(p.ID_CONTA_MULTAS_PAGOS),
			DescontosRecebidos: int(p.ID_CONTA_DESCONTOS_RECEBIDOS),
			JurosPagosDEB: int(p.ID_CONTA_JUROS_PAGOS_DEBITO),
			MultasPagosDEB: int(p.ID_CONTA_MULTAS_PAGOS_DEBITO),
			DescontosRecebidosDEB: int(p.ID_CONTA_DESCONTOS_RECEBIDOS_DEBITO),
			JurosRecebidos: int(p.ID_CONTA_JUROS_RECEBIDOS),
			MultasRecebidos: int(p.ID_CONTA_MULTAS_RECEBIDOS),
			AcrescimosRecebidos: int(p.ID_CONTA_ACRESCIMOS_RECEBIDOS),
			DescontosConcedidos: int(p.ID_CONTA_DESCONTOS_CONCEDIDOS),
			JurosRecebidosDEB: int(p.ID_CONTA_JUROS_RECEBIDOS_DEBITO),
			MultasRecebidosDEB: int(p.ID_CONTA_MULTAS_RECEBIDOS_DEBITO),
			AcrescimosRecebidosDEB: int(p.ID_CONTA_ACRESCIMOS_RECEBIDOS_DEBITO),
			DescontosConcedidosDEB: int(p.ID_CONTA_DESCONTOS_CONCEDIDOS_DEBITO),
			NFSe_IRRF_DEB: int(p.ID_CONTA_NFSE_IRRF_DEBITO),
			NFSe_IRRF_CRE: int(p.ID_CONTA_NFSE_IRRF_CREDITO),
			NFSe_PIS_DEB: int(p.ID_CONTA_NFSE_PIS_DEBITO),
			NFSe_PIS_CRE: int(p.ID_CONTA_NFSE_PIS_CREDITO),
			NFSe_COFINS_DEB: int(p.ID_CONTA_NFSE_COFINS_DEBITO),
			NFSe_COFINS_CRE: int(p.ID_CONTA_NFSE_COFINS_CREDITO),
			NFSe_CSLL_DEB: int(p.ID_CONTA_NFSE_CSLL_DEBITO),
			NFSe_CSLL_CRE: int(p.ID_CONTA_NFSE_CSLL_CREDITO),
			HistoJurosPagos: int(p.ID_HISTO_JUROS_PAGOS),
			HistoMultasPagos: int(p.ID_HISTO_MULTAS_PAGOS),
			HistoDescontosRecebidos: int(p.ID_HISTO_DESCONTOS_RECEBIDOS),
			HistoJurosRecebidos: int(p.ID_HISTO_JUROS_RECEBIDOS),
			HistoMultaRecebidos: int(p.ID_HISTO_MULTAS_RECEBIDOS),
			HistoAcrescimosRecebidos: int(p.ID_HISTO_ACRESCIMOS_RECEBIDOS),
			HistoDescontosConcedidos: int(p.ID_HISTO_DESCONTOS_CONCEDIDOS),
			HistoNFSeIRRF: int(p.ID_HISTO_NFSE_IRRF),
			HistoNFSePIS: int(p.ID_HISTO_NFSE_PIS),
			HistoNFSeCOFINS: int(p.ID_HISTO_NFSE_COFINS),
			HistoNFSeCSLL: int(p.ID_HISTO_NFSE_CSLL),
			RecebAluguelLojaPropDEB: int(i.ID_RECEB_ALUGUEL_LOJA_PROP_DEBITO),
			RecebAluguelLojaPropCRE: int(i.ID_RECEB_ALUGUEL_LOJA_PROP_CREDITO),
			RecebAluguelLojaAdmDEB: int(i.ID_RECEB_ALUGUEL_LOJA_ADM_DEBITO),
			RepasseAluguelLiquidoDEB: int(i.ID_REPASSE_ALUGUEL_LOJA_ADM_DEBITO),
			TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO: int(i.ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO),
			TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO: int(i.ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO),
			RepasseBrutoDEB: int(i.ID_REPASSE_BRUTO_DEBITO),
			RepasseBrutoCRE: int(i.ID_REPASSE_BRUTO_CREDITO),
			Imobiliaria_Cod_IRRF: int(i.IMOBILIARIA_COD_IRRF),
			Imobiliaria_Cod_RepasseBruto: int(i.IMOBILIARIA_REPASSE_BRUTO),
			Imobiliaria_Cod_Repasse: int(i.IMOBILIARIA_COD_REPASSE),
			ID_RESSPERATA_DEBITO_PROPRIA: int(i.ID_RESSPERATA_DEBITO_PROPRIA),
			ID_RESSPERATA_CREDITO_PROPRIA: int(i.ID_RESSPERATA_CREDITO_PROPRIA),
			ID_FATURLOJA_DEBITO: int(i.ID_FATURLOJA_DEBITO),
			ID_FATLOJA_CREDITO_REPASSAR_NAO: int(i.ID_FATLOJA_CREDITO_REPASSAR_NAO),
		};
	});
}

/** HistoricoPadrao: histórico do serviço na empresa (operação 'B' = baixa); descrição só se imprime descrição. */
function historicoPadrao(ctx, filial, servico, operacao = 'B') {
	return emCache(ctx, `historico:${filial}:${servico}:${operacao}`, async () => {
		const [h] = await consultar(ctx, `SELECT A.LIG_ID_HISTORICO id, B.DESCRICAO descricao, B.IMPRIMIR_DESCRICAO imprimir
			FROM contabil_param_imobiliaria_historico A LEFT JOIN contabil_historico B ON B.ID_HISTORICO = A.LIG_ID_HISTORICO
			WHERE A.LIG_ID_FILIAL = :filial AND A.LIG_ID_SERVICO = :servico AND A.PROVISAO_BAIXA = :operacao ORDER BY A.ID LIMIT 1`,
		{ filial, servico, operacao });
		if (!h) return { id: 0, descricao: '' };
		return { id: int(h.id), descricao: texto(h.imprimir) === 'S' ? texto(h.descricao) : '' };
	});
}

/** Conta personalizada da locação (locacao_contab_contas); com imóvel só no extra do recebimento. null se não houver. */
function contaLocacao(ctx, locacao, servico, proprietario, imovel = null) {
	return emCache(ctx, `conta:${locacao}:${servico}:${proprietario}:${imovel}`, async () => {
		const [c] = await consultar(ctx, `SELECT IC.LIG_ID_CONTA conta FROM locacao_contab_contas IC
			WHERE IC.LIG_ID_LOCACAO = :locacao AND IC.LIG_ID_SERVICO = :servico AND IC.LIG_ID_PROPRIETARIO = :proprietario
			${imovel === null ? '' : 'AND IC.LIG_ID_IMOVEL = :imovel'} ORDER BY IC.ID LIMIT 1`, { locacao, servico, proprietario, imovel });
		return c ? { conta: int(c.conta) } : null;
	});
}

/** Contas do serviço em Imobiliária > Parâmetros > extras (contabil_param_imobiliaria_extras). null se não houver. */
function paramExtras(ctx, filial, servico) {
	return emCache(ctx, `extras:${filial}:${servico}`, async () => {
		const [e] = await consultar(ctx, `SELECT E.LIG_ID_CONTA_DEBITO debito, E.LIG_ID_CONTA_CREDITO credito
			FROM contabil_param_imobiliaria_extras E WHERE E.ID > 0 AND E.LIG_ID_FILIAL = :filial AND E.LIG_ID_SERVICO = :servico
			ORDER BY E.ID LIMIT 1`, { filial, servico });
		return e ? { debito: int(e.debito), credito: int(e.credito) } : null;
	});
}

/** Primeira baixa do título no financeiro com a conta contábil da conta movimento (contas_mvtos > mv_conta > ct_mvto). */
function movimentoConta(ctx, codigo, pagarReceb) {
	return emCache(ctx, `movimento:${pagarReceb}:${codigo}`, async () => {
		const [m] = await consultar(ctx, `SELECT A.COD_BAIXA cod_baixa, C.LIG_ID_CONTA_CONTABIL conta_contabil,
			C.LIG_ID_HISTORICO lig_id_historico, C.LIG_ID_HISTORICO_PAGAR lig_id_historico_pagar,
			CH.DESCRICAO descricao, CH.IMPRIMIR_DESCRICAO imprimir
			FROM ${ctx.FIN}.contas_mvtos A
			LEFT JOIN ${ctx.FIN}.mv_conta B ON B.CODIGO = A.MVTO_CONTA
			INNER JOIN ${ctx.FIN}.ct_mvto C ON C.CODIGO = B.CONTA
			INNER JOIN plano_contabil D ON D.CODIGO = C.LIG_ID_CONTA_CONTABIL
			LEFT JOIN contabil_historico CH ON CH.ID_HISTORICO = C.LIG_ID_HISTORICO
			WHERE A.CT_PAGAR_RECEB = :codigo AND A.PAGAR_RECEB = :pagarReceb ORDER BY A.CODIGO LIMIT 1`, { codigo, pagarReceb });
		if (!m) return null;
		return {
			cod_baixa: int(m.cod_baixa),
			conta_contabil: int(m.conta_contabil),
			lig_id_historico: int(m.lig_id_historico),
			lig_id_historico_pagar: int(m.lig_id_historico_pagar),
			descricao: texto(m.descricao),
			imprimir: texto(m.imprimir),
		};
	});
}

// ------------------------------------------------------------------------- cdsAuxDeb, cdsAuxMvtoBaixa e efeitos

/** AdicionarDEBITOS: só entra valor maior que zero. */
function adicionarDebito(ctx, l) {
	if (!(l.valor > 0)) return;
	ctx.lancamentos.push({
		exercicio: l.exercicio,
		competencia: l.competencia,
		deb_cre: 'D',
		lig_id_debito: l.debito,
		lig_id_credito: l.credito,
		valor: reais(l.valor),
		historico: l.historico,
		lig_id_historico: l.idHistorico,
		chave_mvto: l.chave,
		cod_baixa: l.codBaixa,
		tipo_lancamento: l.tipo,
		lig_id_ordem: l.ordem,
		lig_id_servico: l.servico,
		status: 'A',
		documento: '',
	});
}

/** AdicionarAuxMvtoBaixa: cdsAuxMvtoBaixa.TIPO_LANCAMENTO tem 1 letra (EX vira E, FT vira F), como o desktop grava. */
function adicionarBaixaParcial(ctx, t, mvtoLoca, servico, valor, tipo) {
	const linha = {
		lig_id_mvto_loca: mvtoLoca,
		lig_id_servico: servico,
		tipo_lancamento: String(tipo).charAt(0),
		valor_utilizado: reais(valor),
		lig_codigo_ct_receb: t.codigo,
	};
	ctx.baixasParciais.push(linha);
	ctx.baixas.novas.push({ ...linha, valor: valor, data_pgto: t.data_pgto });
}

const condRemovidos = (ctx) => (ctx.baixas.removidos.size ? 'AND bx.LIG_CODIGO_CT_RECEB NOT IN (:removidos)' : '');
const novasDe = (ctx, mvtoLoca, servico, tipo) => ctx.baixas.novas.filter((n) => n.lig_id_mvto_loca === mvtoLoca
	&& n.lig_id_servico === servico && n.tipo_lancamento.toUpperCase() === String(tipo).trim().toUpperCase());

/** qryParcial: total já baixado do movimento até a data do pagamento; null quando não há baixa (SUM nulo). */
async function totalBaixado(ctx, mvtoLoca, servico, tipo, dataPgto) {
	const [r] = await consultar(ctx, `SELECT SUM(bx.VALOR_UTILIZADO) total FROM contabil_mvto_baixa bx
		LEFT JOIN ${ctx.FIN}.ct_receb r ON r.CODIGO = bx.LIG_CODIGO_CT_RECEB
		WHERE bx.LIG_ID_MVTO_LOCA = :mvtoLoca AND bx.LIG_ID_SERVICO = :servico AND bx.TIPO_LANCAMENTO = :tipo
		AND r.DATA_PGTO <= :dataPgto ${condRemovidos(ctx)}`,
	{ mvtoLoca, servico, tipo, dataPgto, removidos: [...ctx.baixas.removidos] });
	const novas = novasDe(ctx, mvtoLoca, servico, tipo).filter((n) => n.data_pgto <= dataPgto);
	if ((r?.total === null || r?.total === undefined) && !novas.length) return null;
	return cent(r?.total) + novas.reduce((s, n) => s + n.valor, 0);
}

/** Cad.ZQuery5 do extra: VALOR_UTILIZADO da primeira baixa do movimento/serviço/tipo; null se não houver. */
async function primeiraBaixa(ctx, mvtoLoca, servico, tipo) {
	const [r] = await consultar(ctx, `SELECT bx.VALOR_UTILIZADO valor FROM contabil_mvto_baixa bx
		WHERE bx.LIG_ID_MVTO_LOCA = :mvtoLoca AND bx.LIG_ID_SERVICO = :servico AND bx.TIPO_LANCAMENTO = :tipo ${condRemovidos(ctx)}
		ORDER BY bx.ID LIMIT 1`, { mvtoLoca, servico, tipo, removidos: [...ctx.baixas.removidos] });
	if (r) return cent(r.valor);
	const [nova] = novasDe(ctx, mvtoLoca, servico, tipo);
	return nova ? nova.valor : null;
}

// ------------------------------------------------------------------------------ juros, multas, acréscimos, descontos

/** ImobiliariaBAIXAJurosMultasDescontos ('R' recebimento, 'P' pagamento). Valores em centavos. */
async function jurosMultasDescontos(ctx, modulo, t, codBaixa, { juros, multa, acrescimo, desconto }) {
	const integ = await integracao(ctx, t.filial);
	const sql = modulo === 'R'
		? `SELECT a.LIG_ID_ORDEM_LOCACAO ordem, b.HISTORICO historico FROM locacao_ct_receb a
			INNER JOIN ${ctx.FIN}.ct_receb b ON b.CODIGO = a.LIG_CODIGO_CT_RECEB WHERE a.LIG_CODIGO_CT_RECEB = :codigo ORDER BY a.ID_LIGACAO LIMIT 1`
		: `SELECT a.LIG_ID_ORDEM_ADM ordem, b.HISTORICO historico FROM contrato_adm_ct_pagar a
			INNER JOIN ${ctx.FIN}.ct_pagar b ON b.CODIGO = a.LIG_CODIGO_CT_PAGAR WHERE a.LIG_CODIGO_CT_PAGAR = :codigo ORDER BY a.ID_LIGACAO LIMIT 1`;
	const [info] = await consultar(ctx, sql, { codigo: t.codigo });
	const historico = info ? texto(info.historico) : '';
	const ordem = info ? int(info.ordem) : 0;
	const base = { exercicio: t.exercicio, competencia: t.mes, chave: t.codigo, codBaixa, historico, tipo: modulo, ordem, servico: 0 };
	const itens = modulo === 'R'
		? [
			[juros, integ.JurosRecebidosDEB, integ.JurosRecebidos, integ.HistoJurosRecebidos],
			[multa, integ.MultasRecebidosDEB, integ.MultasRecebidos, integ.HistoMultaRecebidos],
			[acrescimo, integ.AcrescimosRecebidosDEB, integ.AcrescimosRecebidos, integ.HistoAcrescimosRecebidos],
			[desconto, integ.DescontosConcedidosDEB, integ.DescontosConcedidos, integ.HistoDescontosConcedidos],
		]
		: [
			[juros, integ.JurosPagosDEB, integ.JurosPagos, integ.HistoJurosPagos],
			[multa, integ.MultasPagosDEB, integ.MultasPagos, integ.HistoMultasPagos],
			[desconto, integ.DescontosRecebidosDEB, integ.DescontosRecebidos, integ.HistoDescontosRecebidos],
		];
	for (const [valor, debito, credito, idHistorico] of itens) {
		if (valor > 0 && debito > 0 && credito > 0) adicionarDebito(ctx, { ...base, debito, credito, valor, idHistorico });
	}
}

// ---------------------------------------------------------------------------------------- ImobiliariaBAIXA_RECEBER_NOVO

/** qryBaixaReceb (Select DISTINCT ... na ordem da ligação): movimentos P/FT/EX/R ligados ao título. */
async function baixaReceb(ctx, codigo) {
	const linhas = await consultar(ctx, `SELECT LIG.ID_LIGACAO, LIG.LIG_CODIGO_CT_RECEB, LIG.LIG_ID_MVTO_LOCA mvto_loca, LIG.BAIXA_PARCIAL mvto_parcial,
		MV.LIG_ID_ORDEM ordem, MV.REPASSAR repassar, MV.DECIMO decimo, MV.LIG_ID_LOCACAO locacao, MV.DEFINITIVO, MV.LIG_ID_IMOVEL imovel,
		MV.TIPO_IMOVEL, MV.LIG_ID_SERVICO servico, MV.TIPO_LANCAMENTO tipo, MV.OBSERVACAO, MV.LIG_ID_PROPRIETARIO proprietario,
		MV.VALOR_ORIGINAL, A.TIPOADM, A.ALU_GERAR_CONTAB_BAIXA_RECEB, R.DOCUMENTO documento, R.CLIENTE, R.HISTORICO, R.FILIAL filial,
		R.PARCIAL parcial, R.VALOR, R.VALOR_PAGO, R.JUROS juros, R.VALOR_MULTA multa, R.ACRESCIMO acrescimo, R.DESCONTO desconto,
		R.PARCELA parcela, DATE_FORMAT(R.DATA_PGTO, '%Y-%m-%d') data_pgto
		FROM locacao_ct_receb LIG
		JOIN mvto_locacoes MV ON MV.ID_CONTROLE = LIG.LIG_ID_MVTO_LOCA
		LEFT JOIN boxes BO ON BO.ID_BOX = MV.LIG_ID_IMOVEL AND MV.TIPO_IMOVEL = 'B'
		LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = MV.LIG_ID_IMOVEL AND MV.TIPO_IMOVEL = 'S'
		LEFT JOIN box_tipoadmin A ON A.ID_TIPO = IF(MV.TIPO_IMOVEL = 'B', BO.LIG_ID_TIPOADMIN, SU.LIG_ID_TIPOADMIN)
		LEFT JOIN ${ctx.FIN}.ct_receb R ON R.CODIGO = LIG.LIG_CODIGO_CT_RECEB
		WHERE LIG.LIG_CODIGO_CT_RECEB = :codigo AND MV.TIPO_LANCAMENTO IN ('P', 'FT', 'EX', 'R')
		ORDER BY LIG.ID_LIGACAO`, { codigo });
	// DISTINCT do desktop: linhas iguais (fora a chave da ligação) contam uma vez, na ordem em que aparecem
	const vistas = new Set();
	return linhas.filter((l) => {
		const { ID_LIGACAO, ...resto } = l;
		const chave = JSON.stringify(resto, (k, v) => (v && v.type === 'Buffer' ? Buffer.from(v.data).toString('hex') : v));
		if (vistas.has(chave)) return false;
		vistas.add(chave);
		return true;
	});
}

/** qryMvtoGerados com os filtros que o desktop acrescenta conforme o tipo do movimento ligado. */
function mvtoGerados(ctx, br) {
	const tipo = texto(br.tipo);
	let extra = '';
	if (tipo === 'R') extra = 'AND MV.PARCELA = :parcela';
	else if (tipo === 'F' || tipo === 'FT') extra = 'AND MV.REPASSAR = :repassar AND MV.ID_CONTROLE = :mvtoLoca';
	return consultar(ctx, `SELECT MV.ID_CONTROLE, MV.DECIMO, MV.REPASSAR repassar, MV.LIG_ID_LOCACAO locacao, MV.LIG_ID_IMOVEL imovel,
		MV.TIPO_IMOVEL, MV.LIG_ID_SERVICO servico, MV.TIPO_LANCAMENTO tipo, MV.OBSERVACAO observacao,
		MV.LIG_ID_PROPRIETARIO proprietario, MV.VALOR_ORIGINAL, MV.VALOR_ALUGUEL valor_aluguel, MV.VALOR_DESCONTO valor_desconto,
		MV.VALOR valor, MV.LIG_ID_ORDEM ordem, A.TIPOADM tipoadm
		FROM mvto_locacoes MV
		LEFT JOIN boxes BO ON BO.ID_BOX = MV.LIG_ID_IMOVEL AND MV.TIPO_IMOVEL = 'B'
		LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = MV.LIG_ID_IMOVEL AND MV.TIPO_IMOVEL = 'S'
		LEFT JOIN box_tipoadmin A ON A.ID_TIPO = IF(MV.TIPO_IMOVEL = 'B', BO.LIG_ID_TIPOADMIN, SU.LIG_ID_TIPOADMIN)
		WHERE MV.LIG_ID_ORDEM = :ordem AND MV.LIG_ID_LOCACAO = :locacao AND MV.LIG_ID_PROPRIETARIO = :proprietario
		AND MV.LIG_ID_IMOVEL = :imovel AND MV.DECIMO = :decimo AND A.ALU_GERAR_CONTAB_BAIXA_RECEB = 'S'
		AND MV.TIPO_LANCAMENTO NOT IN ('X') ${extra}
		ORDER BY MV.TIPO_LANCAMENTO, MV.ID_CONTROLE`, {
		ordem: int(br.ordem), locacao: int(br.locacao), proprietario: int(br.proprietario), imovel: int(br.imovel),
		decimo: texto(br.decimo), parcela: int(br.parcela), repassar: texto(br.repassar).trim(), mvtoLoca: int(br.mvto_loca),
	});
}

async function receber(ctx, t) {
	const integ = await integracao(ctx, t.filial);
	const linhasBaixa = await baixaReceb(ctx, t.codigo);
	const mov = await movimentoConta(ctx, t.codigo, 'R');
	let pValorBaixa = t.valor; // Currency, consumido pelas linhas
	let pCodBaixa = t.cod_baixa;
	let jurosTitulo = null; // fValorJuros, fValorMulta... da última linha
	if (!linhasBaixa.length) {
		avisar(ctx, 'titulo_sem_movimento', `Título ${t.codigo} (${t.documento}): nenhuma parcela, extra, faturamento de loja ou res sperata da locação ligado ao título; nenhum lançamento.`);
	}
	const base = (mv, extra) => ({ exercicio: t.exercicio, competencia: t.mes, chave: t.codigo, ordem: int(mv.ordem), servico: int(mv.servico), ...extra });

	for (const br of linhasBaixa) {
		const juros = cent(br.juros);
		const multa = cent(br.multa);
		const acrescimo = cent(br.acrescimo);
		const desconto = cent(br.desconto);
		jurosTitulo = { juros, multa, acrescimo, desconto };
		const mvtoLoca = int(br.mvto_loca);
		const filial = int(br.filial);
		const dataPgto = texto(br.data_pgto);
		const parcial = texto(br.parcial).charAt(0) === 'S' || texto(br.mvto_parcial).charAt(0) === 'S';
		const documento = texto(br.documento);
		let lancAluguel = 0;
		let valorIR = 0;
		let valorParcial = 0;
		let xValor = 0;
		const mvtos = (await mvtoGerados(ctx, br)).map((m) => ({
			...m, tipo: texto(m.tipo), observacao: texto(m.observacao), repassar: texto(m.repassar), tipoadm: texto(m.tipoadm),
			servico: int(m.servico), locacao: int(m.locacao), proprietario: int(m.proprietario), imovel: int(m.imovel),
		}));

		// ETAPA 1) valores do faturamento
		for (const mv of mvtos) {
			const t1 = mv.tipo.charAt(0);
			if (t1 === 'P') {
				lancAluguel = cent(mv.valor_aluguel) - cent(mv.valor_desconto);
				if (parcial) valorParcial = pValorBaixa;
			} else if (t1 === 'R') {
				lancAluguel = cent(mv.valor);
			} else if (mv.tipo === 'IR') {
				valorIR = cent(mv.valor);
			}
		}
		if (valorIR > 0) lancAluguel -= valorIR; // Chamado 27335

		// ETAPA 2) baixa parcial, extras e faturamento de loja
		const servExtra = [];
		const valorExtra = [];
		let J = 0;
		let bx1 = 0;
		let bx2 = 0;
		let faturLojaBX = 0;
		for (const mv of mvtos) {
			const tipo = mv.tipo;
			if (['P', 'R'].includes(tipo.charAt(0))) {
				const tb = await totalBaixado(ctx, mvtoLoca, mv.servico, tipo, dataPgto);
				if (tb !== null && tb > 0) {
					if (lancAluguel >= tb) lancAluguel -= tb;
					if (lancAluguel > 0 && valorParcial > 0) {
						if (valorParcial >= lancAluguel) {
							bx1 = lancAluguel;
							pValorBaixa = valorParcial - lancAluguel;
						} else {
							bx1 = valorParcial;
							lancAluguel = 0;
							pValorBaixa = 0;
							valorParcial = 0;
						}
					}
					if (lancAluguel === 0 && valorParcial !== 0) {
						bx1 = valorParcial;
						pValorBaixa = 0;
						valorParcial = 0;
					}
				} else if (lancAluguel > 0 && pValorBaixa > 0) {
					// 1ª baixa: o aluguel leva o valor do título (os extras/faturamento saem dele abaixo)
					bx1 = pValorBaixa;
					lancAluguel = 0;
					pValorBaixa = 0;
					valorParcial = 0;
				}
				bx2 = bx1;
			} else if (tipo === 'E' || tipo === 'EX') {
				let extra = cent(mv.valor);
				J += 1;
				const guardar = (valor) => {
					if (!servExtra[J]) {
						valorExtra[J] = valor;
						servExtra[J] = mv.servico;
					}
				};
				if (bx1 > extra) {
					const tb = await totalBaixado(ctx, mvtoLoca, mv.servico, tipo, dataPgto);
					if (tb !== null && tb > 0) extra = cent(mv.valor) >= tb ? extra - tb : 0;
					if (extra > 0) {
						if (tipo === 'E') {
							guardar(extra);
							if (bx1 >= extra) bx1 -= extra;
						} else if (pValorBaixa > 0) {
							if (pValorBaixa >= extra) {
								guardar(extra);
								pValorBaixa -= extra;
							} else {
								guardar(pValorBaixa);
								pValorBaixa = 0;
							}
						} else {
							guardar(extra);
						}
					}
				} else {
					guardar(extra);
				}
			} else if (tipo === 'F' || tipo === 'FT') {
				let faturLoja = cent(mv.valor);
				const tb = await totalBaixado(ctx, mvtoLoca, mv.servico, tipo, dataPgto);
				if (tb !== null && tb > 0) faturLoja = cent(mv.valor) >= tb ? faturLoja - tb : 0;
				if (faturLoja > 0) {
					if (tipo === 'F') {
						faturLojaBX = faturLoja;
						if (bx1 !== 1) {
							if (bx1 >= faturLoja) {
								bx1 -= faturLoja;
								bx2 = bx1;
							}
						} else {
							bx1 = 0;
						}
					} else if (pValorBaixa > 0) {
						if (pValorBaixa >= faturLoja) {
							faturLojaBX = faturLoja;
							pValorBaixa -= faturLoja;
						} else {
							faturLojaBX = pValorBaixa;
							pValorBaixa = 0;
						}
					} else {
						faturLojaBX = faturLoja;
					}
				}
			}
		}

		if (mov && pCodBaixa === 0) pCodBaixa = mov.cod_baixa;

		// 2º lançamento: débito na conta contábil da conta movimento da baixa
		const segundo = (mv, historicoSemConta, idHistoricoSemConta) => {
			if (!mov) return { debito: 0, historico: historicoSemConta, idHistorico: idHistoricoSemConta };
			return {
				debito: mov.conta_contabil,
				historico: mov.imprimir === 'S' ? `${mov.descricao} ${mv.observacao}` : mv.observacao,
				idHistorico: mov.lig_id_historico,
			};
		};

		// Lançamentos contábeis
		let tipoLoja = '';
		J = 0;
		for (const mv of mvtos) {
			if (tipoLoja === '') tipoLoja = mv.tipoadm;
			const tipo = mv.tipo;
			if (bx1 > 0 && ['P', 'R'].includes(tipo.charAt(0))) {
				// Recebimento do aluguel: 1º lançamento
				let debito = 0;
				let credito = 0;
				if (tipoLoja === 'P') {
					debito = integ.RecebAluguelLojaPropDEB;
					credito = integ.RecebAluguelLojaPropCRE;
				} else if (tipoLoja === 'A') {
					const conta = await contaLocacao(ctx, mv.locacao, mv.servico, mv.proprietario);
					if (conta) {
						debito = integ.RecebAluguelLojaAdmDEB;
						credito = conta.conta;
					}
					if (credito === 0 && tipo === 'R' && mv.repassar === 'N') {
						debito = integ.ID_RESSPERATA_DEBITO_PROPRIA;
						credito = integ.ID_RESSPERATA_CREDITO_PROPRIA;
					}
				}
				const hp = await historicoPadrao(ctx, filial, mv.servico, 'B');
				let historico = `${hp.descricao} ${mv.observacao}`;
				if (debito > 0 && credito > 0) {
					adicionarDebito(ctx, base(mv, { debito, credito, valor: bx1, historico, idHistorico: hp.id, codBaixa: pCodBaixa, tipo: 'R' }));
				} else {
					avisar(ctx, 'sem_conta', `Título ${t.codigo} (${documento}): não há contas para o recebimento do aluguel nos parâmetros da imobiliária nem na locação ${mv.locacao} (serviço ${mv.servico}, proprietário ${mv.proprietario}); o 1º lançamento não foi gerado.`);
					bx1 = 0;
				}
				// 2º lançamento: aluguel + juros + multa + acréscimo - desconto
				credito = debito;
				const s = segundo(mv, historico, hp.id);
				historico = s.historico;
				if (s.debito > 0 && credito > 0) {
					adicionarDebito(ctx, base(mv, { debito: s.debito, credito, valor: bx2 + juros + multa + acrescimo - desconto, historico, idHistorico: s.idHistorico, codBaixa: pCodBaixa, tipo: 'R' }));
				} else {
					avisar(ctx, 'sem_conta', `Título ${t.codigo} (${documento}): não há conta contábil ligada à conta movimento da baixa; o 2º lançamento do aluguel não foi gerado.`);
					bx2 = 0;
				}
				if (bx1 > 0 && parcial) adicionarBaixaParcial(ctx, { ...t, data_pgto: dataPgto }, mvtoLoca, mv.servico, bx1, tipo);
			} else if (tipo === 'E' || tipo === 'EX') {
				J += 1;
				xValor = 0;
				if ((servExtra[J] || 0) === mv.servico) xValor = valorExtra[J] || 0;
				let lancarExtra = false;
				if (bx1 >= xValor && xValor > 0) {
					const ja = await primeiraBaixa(ctx, mvtoLoca, mv.servico, tipo.trim());
					if (ja === null || xValor !== ja) lancarExtra = true;
				}
				if (lancarExtra && xValor > 0) {
					let debito = 0;
					let credito = 0;
					const pe = await paramExtras(ctx, filial, mv.servico);
					if (pe) {
						debito = pe.debito;
						credito = pe.credito;
					}
					if (mv.repassar === 'S') {
						const conta = await contaLocacao(ctx, mv.locacao, mv.servico, mv.proprietario, mv.imovel);
						if (conta) credito = conta.conta;
					}
					if (debito > 0 && credito > 0) {
						const hp = await historicoPadrao(ctx, filial, mv.servico, 'B');
						let historico = `${hp.descricao} ${mv.observacao}`;
						adicionarDebito(ctx, base(mv, { debito, credito, valor: xValor, historico, idHistorico: hp.id, codBaixa: pCodBaixa, tipo: 'R' }));
						if (xValor > 0 && parcial) adicionarBaixaParcial(ctx, { ...t, data_pgto: dataPgto }, mvtoLoca, mv.servico, xValor, tipo);
						valorExtra[J] = 0;
						servExtra[J] = 0;
						// 2º lançamento do extra: só quando não há aluguel — nunca acontece aqui (bx1 >= xValor > 0), como no desktop
						if (bx1 === 0) {
							credito = debito;
							const s = segundo(mv, historico, hp.id);
							historico = s.historico;
							if (s.debito > 0 && credito > 0) {
								adicionarDebito(ctx, base(mv, { debito: s.debito, credito, valor: xValor + juros + multa + acrescimo - desconto, historico, idHistorico: s.idHistorico, codBaixa: pCodBaixa, tipo: 'R' }));
							}
						}
					} else {
						avisar(ctx, 'sem_conta', `Título ${t.codigo} (${documento}): não há contas para o extra (serviço ${mv.servico}) nos parâmetros da imobiliária; o lançamento do extra não foi gerado.`);
						xValor = 0;
						valorExtra[J] = 0;
						servExtra[J] = 0;
					}
				}
			} else if (tipo === 'F' || tipo === 'FT') {
				// Faturamento de loja (xValor fica com o valor anterior quando não há faturamento a baixar, como no desktop)
				if (faturLojaBX > 0) xValor = faturLojaBX;
				let credito = 0;
				let debito = integ.ID_FATURLOJA_DEBITO;
				if (mv.repassar === 'S') {
					const conta = await contaLocacao(ctx, mv.locacao, mv.servico, mv.proprietario);
					if (conta) credito = conta.conta;
				} else {
					credito = integ.ID_FATLOJA_CREDITO_REPASSAR_NAO;
				}
				if (debito > 0 && credito > 0 && xValor > 0) {
					const hp = await historicoPadrao(ctx, filial, mv.servico, 'B');
					let historico = `${hp.descricao} ${mv.observacao}`;
					adicionarDebito(ctx, base(mv, { debito, credito, valor: xValor, historico, idHistorico: hp.id, codBaixa: pCodBaixa, tipo: 'R' }));
					if (xValor > 0 && parcial) adicionarBaixaParcial(ctx, { ...t, data_pgto: dataPgto }, mvtoLoca, mv.servico, xValor, tipo);
					if (faturLojaBX > 0) faturLojaBX = 0;
					credito = debito;
					const s = segundo(mv, historico, hp.id);
					historico = s.historico;
					debito = s.debito;
					if (tipo === 'FT') xValor = xValor + juros + multa + acrescimo - desconto;
					if (debito > 0 && credito > 0) {
						adicionarDebito(ctx, base(mv, { debito, credito, valor: xValor, historico, idHistorico: s.idHistorico, codBaixa: pCodBaixa, tipo: 'R' }));
					} else {
						avisar(ctx, 'sem_conta', `Título ${t.codigo} (${documento}): não há conta contábil ligada à conta movimento da baixa; o 2º lançamento do faturamento de loja não foi gerado.`);
						xValor = 0;
					}
				} else {
					avisar(ctx, 'sem_conta', `Título ${t.codigo} (${documento}): não há contas para o faturamento de loja (locação ${mv.locacao}, serviço ${mv.servico}); o lançamento não foi gerado.`);
					xValor = 0;
					if (faturLojaBX > 0) faturLojaBX = 0;
				}
			}
		}
	}

	// Juros, multa, acréscimo e desconto do título (13/09/2019)
	if (jurosTitulo && (jurosTitulo.juros || jurosTitulo.multa || jurosTitulo.acrescimo || jurosTitulo.desconto)) {
		await jurosMultasDescontos(ctx, 'R', t, pCodBaixa, jurosTitulo);
	}
	// Só aviso (o desktop não conferia): encargos do título que não fecham com o valor pago numa baixa total
	const ultima = linhasBaixa[linhasBaixa.length - 1];
	if (ultima && jurosTitulo && !t.parcial) {
		const esperado = cent(ultima.VALOR) + jurosTitulo.juros + jurosTitulo.multa + jurosTitulo.acrescimo - jurosTitulo.desconto;
		const pago = cent(ultima.VALOR_PAGO);
		if (esperado !== pago) {
			avisar(ctx, 'encargos_divergentes', `Título ${t.codigo} (${t.documento}): valor + juros + multa + acréscimo - desconto `
				+ `dá ${reais(esperado).toFixed(2)}, mas o valor pago é ${reais(pago).toFixed(2)}; o lançamento na conta da baixa usa a soma, `
				+ 'como no desktop. Confira os encargos do título antes de gravar.');
		}
	}
}

// ---------------------------------------------------------------------------------------- ImobiliariaBAIXA_PAGAR_NOVO

/** Pré-nota de serviço com a primeira ligação (contrato_adm_ct_pagar) que aponta para ela, já com as ligações trocadas no cálculo. */
async function lerPrenota(ctx, id) {
	const [s] = await consultar(ctx, `SELECT S.VALOR_IRRF irrf, S.VALOR_PIS pis, S.VALOR_COFINS cofins, S.VALOR_CSLL csll, S.HISTORICO historico
		FROM prenota_servico S WHERE S.ID = :id LIMIT 1`, { id });
	if (!s) return null;
	const trocados = [...ctx.prenotas.keys()];
	const ligacoes = await consultar(ctx, `SELECT A.ID_LIGACAO, A.LIG_CODIGO_CT_PAGAR codigo, A.LIG_ID_PRENOTA prenota, A.LIG_ID_ORDEM_ADM ordem
		FROM contrato_adm_ct_pagar A WHERE A.LIG_ID_PRENOTA = :id ${trocados.length ? 'OR A.LIG_CODIGO_CT_PAGAR IN (:trocados)' : ''}
		ORDER BY A.ID_LIGACAO`, { id, trocados });
	const ligacao = ligacoes.find((a) => (ctx.prenotas.has(int(a.codigo)) ? ctx.prenotas.get(int(a.codigo)) : int(a.prenota)) === id);
	if (!ligacao) return null;
	const irrf = cent(s.irrf);
	const pis = cent(s.pis);
	const cofins = cent(s.cofins);
	const csll = cent(s.csll);
	return { irrf, pis, cofins, csll, tributos: irrf + pis + cofins + csll, historico: texto(s.historico), ordem: int(ligacao.ordem) };
}

/** qryMvtoRepasseGerados: movimentos do repasse ligados ao título, por proprietário, locação e tipo. */
async function mvtoRepasse(ctx, codigo, preNota, proprietario, ordem) {
	const linhas = await consultar(ctx, `SELECT M.ID_CONTROLE id_controle, M.LIG_ID_PROPRIETARIO proprietario, M.LIG_ID_LOCACAO locacao,
		M.TIPO_LANCAMENTO tipo, M.LIG_ID_PRENOTA prenota, M.LIG_ID_IMOVEL imovel, M.LIG_ID_ORDEM_ADM ordem, M.LIG_ID_SERVICO servico,
		M.BASE_CALCULO_IR base_ir, M.LIG_CODIGO_CT_RECEB_GERADOR gerador, M.VALOR_ALUGUEL valor_aluguel, M.VALOR_DESCONTO valor_desconto,
		M.VALOR valor, M.DECIMO decimo, BO.LIG_ID_FILIAL filial_imovel, M.OBSERVACAO observacao_mvto, R.HISTORICO historico_receb
		FROM contrato_adm_ct_pagar P
		LEFT JOIN mvto_contrato_adm M ON M.LIG_ID_ORDEM_ADM = P.LIG_ID_ORDEM_ADM
		LEFT JOIN boxes BO ON BO.ID_BOX = M.LIG_ID_IMOVEL
		LEFT OUTER JOIN ${ctx.FIN}.ct_receb R ON R.CODIGO = M.LIG_CODIGO_CT_RECEB_GERADOR
		WHERE P.ID_LIGACAO > 0 AND P.LIG_CODIGO_CT_PAGAR = :codigo
		${preNota ? 'AND P.LIG_ID_PRENOTA = M.LIG_ID_PRENOTA' : 'AND M.LIG_ID_PROPRIETARIO = :proprietario AND M.LIG_ID_ORDEM_ADM = :ordem'}
		ORDER BY M.LIG_ID_PROPRIETARIO, M.LIG_ID_LOCACAO, M.TIPO_LANCAMENTO, P.ID_LIGACAO, M.ID_CONTROLE`, { codigo, proprietario, ordem });
	return linhas.map((m) => ({
		id_controle: int(m.id_controle),
		proprietario: int(m.proprietario),
		locacao: int(m.locacao),
		tipo: texto(m.tipo).toUpperCase(),
		prenota: int(m.prenota),
		imovel: int(m.imovel),
		ordem: int(m.ordem),
		servico: int(m.servico),
		base_ir: cent(m.base_ir),
		gerador: int(m.gerador),
		valor_aluguel: cent(m.valor_aluguel),
		valor_desconto: cent(m.valor_desconto),
		valor: cent(m.valor),
		decimo: texto(m.decimo),
		filial_imovel: int(m.filial_imovel),
		// if(M.LIG_CODIGO_CT_RECEB_GERADOR = 0, M.OBSERVACAO, R.HISTORICO)
		observacao: int(m.gerador) === 0 ? texto(m.observacao_mvto) : texto(m.historico_receb),
	}));
}

/** Soma de mvto_contrato_adm (SUM nulo = 0). */
async function somaMvtoAdm(ctx, chave, sql, replacements) {
	return emCache(ctx, chave, async () => {
		const [r] = await consultar(ctx, sql, replacements);
		return cent(r?.total);
	});
}

/** BuscaValorRepasseExtraSubtrair: repasse de extras (RE/REE) do imóvel/locação, subtraído do bruto. */
const repasseExtraSubtrair = (ctx, m) => somaMvtoAdm(ctx, `ree:${m.ordem}:${m.proprietario}:${m.imovel}:${m.locacao}:${m.decimo}`,
	`SELECT SUM(VALOR) total FROM mvto_contrato_adm WHERE TIPO_LANCAMENTO IN ('RE', 'REE') AND DECIMO = :decimo
	AND LIG_ID_ORDEM_ADM = :ordem AND LIG_ID_PROPRIETARIO = :proprietario AND LIG_ID_IMOVEL = :imovel AND LIG_ID_LOCACAO = :locacao`, m);

/** BuscaValorExtraSubtrair: extras (EX) do proprietário na ordem, subtraídos uma vez do primeiro líquido. */
const extraSubtrair = (ctx, m) => somaMvtoAdm(ctx, `ex:${m.ordem}:${m.proprietario}:${m.decimo}`,
	`SELECT SUM(VALOR) total FROM mvto_contrato_adm WHERE TIPO_LANCAMENTO IN ('EX') AND DECIMO = :decimo
	AND LIG_ID_ORDEM_ADM = :ordem AND LIG_ID_PROPRIETARIO = :proprietario`, m);

/** ValorIMPOSTO_PF: IR do proprietário (lançamento IR do imóvel 'B' gerado pelo mesmo recebimento). */
async function valorImpostoPF(ctx, m) {
	const [r] = await consultar(ctx, `SELECT M.VALOR valor FROM mvto_contrato_adm M WHERE M.LIG_ID_ORDEM_ADM = :ordem AND M.LIG_ID_IMOVEL = :imovel
		AND M.TIPO_IMOVEL = 'B' AND M.LIG_ID_PROPRIETARIO = :proprietario AND M.LIG_CODIGO_CT_RECEB_GERADOR = :gerador
		AND M.TIPO_LANCAMENTO = 'IR' ORDER BY M.ID_CONTROLE LIMIT 1`, m);
	return r ? cent(r.valor) : 0;
}

/** Taxas (TA) do proprietário/imóvel na ordem para o tipo de lançamento, já com as ligações feitas no cálculo. */
async function taxasDoTipo(ctx, m, tipo) {
	const linhas = await consultar(ctx, `SELECT ID_CONTROLE id, VALOR valor, LIG_ID_CONTROLE lig, DECIMO decimo FROM mvto_contrato_adm
		WHERE TIPO_LANCAMENTO = 'TA' AND LIG_ID_ORDEM_ADM = :ordem AND LIG_ID_PROPRIETARIO = :proprietario AND LIG_ID_IMOVEL = :imovel
		AND TAXA_TIPO_LANCAMENTO = :tipo ORDER BY ID_CONTROLE`, { ordem: m.ordem, proprietario: m.proprietario, imovel: m.imovel, tipo });
	return linhas.map((l) => {
		const id = int(l.id);
		return { id, valor: cent(l.valor), decimo: texto(l.decimo), lig: ctx.taxas.has(id) ? ctx.taxas.get(id) : int(l.lig) };
	});
}

/** ValorTaxaAdmDoTipoLancamento: taxa já ligada ao lançamento base (LIG_ID_CONTROLE). */
async function valorTaxaDoTipo(ctx, m) {
	const taxa = (await taxasDoTipo(ctx, m, m.tipo.trim())).find((x) => x.lig === m.id_controle);
	return taxa ? taxa.valor : 0;
}

/** BuscarValorTaxaAdm: liga as taxas ainda sem ligação (AtualizarLigacao) e relê a taxa do lançamento base. */
async function buscarValorTaxaAdm(ctx, t, m) {
	const soltas = (await taxasDoTipo(ctx, m, m.tipo)).filter((x) => x.decimo === m.decimo && x.lig === 0);
	if (!soltas.length) return 0;
	const [atu] = await consultar(ctx, `SELECT COALESCE(D.PERC_TAXA_ADM, 0) perc_taxa_adm, B.TAXA_DECIMO_PERC taxa_decimo_perc
		FROM locacao_imoveis A
		LEFT JOIN box_socios B ON B.LIG_ID_BOX = A.LIG_ID_IMOVEL
		LEFT JOIN contrato_adm C ON C.LIG_ID_IMOVEL = A.LIG_ID_IMOVEL
		LEFT JOIN contrato_adm_repasse D ON D.LIG_ID_CONTRATO = C.ID_CONTRATO AND D.LIG_ID_PROPRIETARIO = B.LIG_CODIGO_SOCIO
		WHERE A.LIG_ID_LOCACAO = :locacao AND B.LIG_CODIGO_SOCIO = :proprietario ORDER BY C.ID_CONTRATO DESC LIMIT 1`,
	{ locacao: m.locacao, proprietario: m.proprietario });
	if (atu) {
		const perc = Number(m.decimo === 'S' ? atu.taxa_decimo_perc : atu.perc_taxa_adm) || 0;
		const bases = await consultar(ctx, `SELECT ID_CONTROLE id, VALOR valor, BASE_CALCULO_IR base_ir, VALOR_ALUGUEL valor_aluguel,
			VALOR_DESCONTO valor_desconto FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_ADM = :ordem AND LIG_ID_PROPRIETARIO = :proprietario
			AND LIG_ID_IMOVEL = :imovel AND DECIMO = :decimo AND TIPO_LANCAMENTO = :tipo ORDER BY ID_CONTROLE`,
		{ ordem: m.ordem, proprietario: m.proprietario, imovel: m.imovel, decimo: m.decimo, tipo: m.tipo });
		for (const ta of soltas) {
			for (const b of bases) {
				let baseCalculo;
				if (m.tipo === 'RF') baseCalculo = cent(b.base_ir);
				else if (m.tipo === 'RFF') baseCalculo = cent(b.valor);
				else baseCalculo = cent(b.valor_aluguel) - cent(b.valor_desconto); // aluguel - desconto
				const taxa = Math.round(Number(((baseCalculo * perc) / 100).toFixed(6))); // RoundTo(-2), em centavos
				if (Math.abs(taxa - ta.valor) <= 2) {
					const id = int(b.id);
					ctx.taxas.set(ta.id, id);
					ctx.efeitos.push({
						tipo: 'ligar_taxa_adm',
						banco: 'principal',
						tabela: 'mvto_contrato_adm',
						valores: { LIG_ID_CONTROLE: id, PERC_TAXA_ADM: perc },
						onde: { ID_CONTROLE: ta.id },
						titulo: t.codigo,
						motivo: `Taxa de administração ${ta.id} ligada ao lançamento ${id} (${m.tipo}) — AtualizarLigacao do desktop.`,
					});
				}
			}
		}
	}
	return valorTaxaDoTipo(ctx, m);
}

async function pagar(ctx, t) {
	const integ = await integracao(ctx, t.filial);
	const pFilial = t.filial;
	const base = (m, extra) => ({ exercicio: t.exercicio, competencia: t.mes, chave: t.codigo, codBaixa: t.cod_baixa, tipo: 'P', ordem: m.ordem, servico: m.servico, ...extra });

	// Tipo de lançamento que gerou o repasse: pré-nota ou movimento
	const [mov] = await consultar(ctx, `SELECT P.LIG_ID_ORDEM_ADM ordem, P.LIG_ID_PRENOTA prenota, a.FORNECEDOR fornecedor, f.FIS_JUR fis_jur
		FROM contrato_adm_ct_pagar P
		LEFT JOIN ${ctx.FIN}.ct_pagar a ON a.CODIGO = P.LIG_CODIGO_CT_PAGAR
		LEFT JOIN ${ctx.PUB}.cad_forn f ON f.CODIGO = a.FORNECEDOR
		WHERE P.ID_LIGACAO > 0 AND P.LIG_CODIGO_CT_PAGAR = :codigo ORDER BY P.ID_LIGACAO LIMIT 1`, { codigo: t.codigo });
	const fisJur = mov ? texto(mov.fis_jur) : '';
	const codOrdem = mov ? int(mov.ordem) : 0;
	const codProp = mov ? int(mov.fornecedor) : 0;
	let preNota = false;
	let codPrenota = 0;
	if (mov && int(mov.prenota) > 0) {
		preNota = true;
		codPrenota = int(mov.prenota);
	}
	let tributos = 0;
	if (codPrenota !== 0) {
		const pn = await lerPrenota(ctx, codPrenota);
		if (!pn) preNota = false;
		else tributos = pn.tributos;
	}
	if (fisJur === 'F') tributos = 0;

	const linhas = await mvtoRepasse(ctx, t.codigo, preNota, codProp, codOrdem);
	let exSubtrair = linhas.length ? await extraSubtrair(ctx, linhas[0]) : 0;
	let saldoNegativo = 0; // correção 7: líquido negativo que passa para o movimento seguinte
	let trocasPrenota = 0;

	for (const m of linhas) {
		if (codPrenota !== m.prenota) {
			// O desktop grava a pré-nota do movimento na ligação do título e relê os tributos
			trocasPrenota += 1;
			codPrenota = m.prenota;
			ctx.prenotas.set(t.codigo, codPrenota);
			ctx.efeitos.push({
				tipo: 'vincular_prenota',
				banco: 'principal',
				tabela: 'contrato_adm_ct_pagar',
				valores: { LIG_ID_PRENOTA: codPrenota },
				onde: { LIG_CODIGO_CT_PAGAR: t.codigo },
				titulo: t.codigo,
				motivo: `Pagamento ${t.codigo} ligado à pré-nota ${codPrenota} do movimento ${m.id_controle} — como o desktop faz no recálculo.`,
			});
			if (trocasPrenota === 2) {
				avisar(ctx, 'prenota_varias', `Pagamento ${t.codigo}: os movimentos do repasse têm mais de uma pré-nota; o desktop parava com erro neste título (o recálculo aqui segue com a pré-nota de cada movimento).`);
			}
			const pn = await lerPrenota(ctx, codPrenota);
			if (!pn) preNota = false;
			else tributos = pn.tributos;
			if (fisJur === 'F') tributos = 0;
		}

		let codServico = m.servico;
		const observacao = ORDEM_LOCACAO(m.observacao);
		const reeSubtrair = await repasseExtraSubtrair(ctx, m);

		if (TIPOS_REPASSE.includes(m.tipo)) {
			// 1º lançamento: repasse bruto (aluguel bruto - desconto - repasse de extras - IR do proprietário)
			let debito = 0;
			let credito = 0;
			let bruto = 0;
			const maior = m.base_ir < m.valor ? m.valor : m.base_ir;
			if (m.tipo === 'RA') {
				debito = integ.RepasseBrutoDEB;
				credito = integ.RepasseBrutoCRE;
				bruto = m.valor_aluguel - m.valor_desconto;
			} else if (m.tipo === 'RR' || m.tipo === 'RRR' || m.tipo === 'RF' || m.tipo === 'RFF') {
				debito = integ.RepasseBrutoDEB;
				credito = integ.RepasseBrutoCRE;
				bruto = maior;
			} else {
				bruto = maior; // RE / REE: repasse de extras
			}
			const impostoPF = await valorImpostoPF(ctx, m);
			let taxa = await valorTaxaDoTipo(ctx, m);
			if (taxa === 0) taxa = await buscarValorTaxaAdm(ctx, t, m);
			bruto -= reeSubtrair;
			let liquido = bruto - taxa - exSubtrair;
			exSubtrair = 0;
			bruto -= impostoPF;

			if (debito === 0) {
				let conta = null;
				if (m.tipo === 'RE' || m.tipo === 'REE') {
					conta = await contaLocacao(ctx, m.locacao, m.servico, m.proprietario);
				} else {
					codServico = integ.Imobiliaria_Cod_RepasseBruto;
					conta = await contaLocacao(ctx, m.locacao, codServico, m.proprietario);
				}
				let contas = conta ? { debito: conta.conta, credito: conta.conta } : null;
				if (!contas) contas = await paramExtras(ctx, pFilial, m.servico);
				if (contas) {
					if (m.tipo === 'RE' || m.tipo === 'REE') credito = contas.credito;
					debito = contas.debito;
				}
			}
			const hp = await historicoPadrao(ctx, pFilial, codServico, 'B');
			if (debito > 0 && credito > 0 && bruto > 0) {
				adicionarDebito(ctx, base(m, { debito, credito, valor: bruto, historico: `${hp.descricao} ${observacao}`, idHistorico: hp.id }));
			} else if (bruto > 0) {
				avisar(ctx, 'sem_conta', `Pagamento ${t.codigo}: não há conta para o repasse bruto (locação ${m.locacao}, serviço ${m.servico}, proprietário ${m.proprietario}); o 1º lançamento não foi gerado.`);
			}

			// 2º lançamento: valor líquido (+ tributos da NFS-e só no primeiro movimento)
			liquido = liquido + tributos - impostoPF;
			// Correção 7: líquido negativo (extras do proprietário e tributos maiores que o líquido do movimento) é descontado
			// dos movimentos seguintes; o desktop descartava a diferença e os usuários acertavam o lote à mão
			liquido += saldoNegativo;
			saldoNegativo = liquido < 0 ? liquido : 0;
			const sTrib = tributos !== 0 ? ' + Tributos' : '';
			tributos = 0;
			if (debito > 0 && credito > 0 && liquido > 0) {
				debito = integ.RepasseAluguelLiquidoDEB;
				codServico = integ.Imobiliaria_Cod_Repasse;
				const hp2 = await historicoPadrao(ctx, pFilial, codServico, 'B');
				const historico = `${hp2.descricao} ${observacao} ${sTrib}`;
				const mc = await movimentoConta(ctx, t.codigo, 'P');
				if (mc) {
					credito = mc.conta_contabil;
					if (debito > 0 && credito > 0) {
						adicionarDebito(ctx, base(m, { debito, credito, valor: liquido, historico, idHistorico: mc.lig_id_historico_pagar }));
					} else {
						avisar(ctx, 'sem_conta', `Pagamento ${t.codigo}: falta a conta do repasse líquido nos parâmetros da imobiliária ou a conta contábil da conta movimento; o 2º lançamento não foi gerado.`);
					}
				} else {
					avisar(ctx, 'sem_conta', `Pagamento ${t.codigo}: não há conta contábil ligada à conta movimento da baixa; o 2º lançamento do repasse não foi gerado.`);
				}
			}
		}

		if (m.tipo === 'TA') {
			// 3º: taxa de administração (contas fixas nos parâmetros da imobiliária)
			const hp = await historicoPadrao(ctx, pFilial, m.servico, 'B');
			const debito = integ.TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO;
			const credito = integ.TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO;
			if (debito > 0 && credito > 0) {
				adicionarDebito(ctx, base(m, { debito, credito, valor: m.valor, historico: `${hp.descricao} ${observacao}`, idHistorico: hp.id }));
			} else {
				avisar(ctx, 'sem_conta', `Pagamento ${t.codigo}: não há contas para a taxa de administração nos parâmetros da imobiliária; o lançamento da taxa não foi gerado.`);
			}
		} else if (m.tipo === 'EX' && m.valor > 0) {
			// Extra do proprietário: só o 1º lançamento (chamado 36642)
			const pe = await paramExtras(ctx, pFilial, m.servico);
			if (pe && pe.debito > 0 && pe.credito > 0) {
				const hp = await historicoPadrao(ctx, m.filial_imovel, m.servico, 'B');
				adicionarDebito(ctx, base(m, { debito: pe.debito, credito: pe.credito, valor: m.valor, historico: `${hp.descricao} ${observacao}`, idHistorico: hp.id }));
			} else {
				avisar(ctx, 'sem_conta', `Pagamento ${t.codigo}: não há contas para os extras do proprietário (locação ${m.locacao}, serviço ${m.servico}, proprietário ${m.proprietario}); o lançamento do extra não foi gerado.`);
			}
		}
	}

	// Juros, multa e desconto do título (13/09/2019)
	const [cp] = await consultar(ctx, `SELECT JUROS juros, VALOR_MULTA multa, DESCONTO desconto FROM ${ctx.FIN}.ct_pagar WHERE CODIGO = :codigo`, { codigo: t.codigo });
	if (cp && (cent(cp.juros) > 0 || cent(cp.multa) > 0 || cent(cp.desconto) > 0)) {
		await jurosMultasDescontos(ctx, 'P', t, t.cod_baixa, { juros: cent(cp.juros), multa: cent(cp.multa), acrescimo: 0, desconto: cent(cp.desconto) });
	}

	// Tributos da NFS-e: IRRF, PIS, COFINS e CSLL (pessoa jurídica com pré-nota)
	if (codPrenota > 0) {
		const pn = await lerPrenota(ctx, codPrenota);
		if (pn && preNota && fisJur !== 'F') {
			const itens = [
				['IRRF', pn.irrf, integ.NFSe_IRRF_DEB, integ.NFSe_IRRF_CRE, integ.HistoNFSeIRRF, integ.Imobiliaria_Cod_IRRF],
				['PIS', pn.pis, integ.NFSe_PIS_DEB, integ.NFSe_PIS_CRE, integ.HistoNFSePIS, 0],
				['COFINS', pn.cofins, integ.NFSe_COFINS_DEB, integ.NFSe_COFINS_CRE, integ.HistoNFSeCOFINS, 0],
				['CSLL', pn.csll, integ.NFSe_CSLL_DEB, integ.NFSe_CSLL_CRE, integ.HistoNFSeCSLL, 0],
			];
			for (const [nome, valor, debito, credito, idHistorico, servico] of itens) {
				if (!(valor > 0)) continue;
				if (debito > 0 && credito > 0) {
					adicionarDebito(ctx, { exercicio: t.exercicio, competencia: t.mes, chave: t.codigo, codBaixa: t.cod_baixa, tipo: 'P', debito, credito, valor, historico: pn.historico, idHistorico, ordem: pn.ordem, servico });
				} else {
					avisar(ctx, 'sem_conta', `Pagamento ${t.codigo}: não há contas para o ${nome} da NFS-e em Imobiliária > Parâmetros > Integração contábil > NFS-e; o lançamento não foi gerado.`);
				}
			}
		}
	}
}

// ------------------------------------------------------------------------------------------------ recálculo do lote

/** Títulos do lote (consulta do ppReGerarLoteContabilClick), um por código: a última linha vale, como no desktop. */
async function titulosDoLote(ctx, modulo, chaves) {
	const receber = modulo === 'R' || modulo === 'I';
	const linhas = await consultar(ctx, receber
		? `SELECT a.LIG_CODIGO_CT_RECEB codigo, a.BAIXA_PARCIAL mvto_parcial, p.FILIAL filial, DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d') data_pgto,
			p.DOCUMENTO documento, p.VALOR valor, p.PARCIAL parcial, p.COMPETENCIA competencia, co.COD_BAIXA cod_baixa
			FROM locacao_ct_receb a
			INNER JOIN ordens_locacao_parcelas o ON o.ID_ORDEM = a.LIG_ID_ORDEM_LOCACAO
			INNER JOIN ${ctx.FIN}.ct_receb p ON p.CODIGO = a.LIG_CODIGO_CT_RECEB
			LEFT JOIN ${ctx.FIN}.contas_mvtos co ON co.CT_PAGAR_RECEB = p.CODIGO AND co.PAGAR_RECEB = 'R'
			WHERE p.VALOR_PAGO <> 0 AND a.LIG_CODIGO_CT_RECEB IN (:chaves)
			ORDER BY p.FILIAL, co.COD_BAIXA, p.DOCUMENTO, a.LIG_CODIGO_CT_RECEB, a.ID_LIGACAO`
		: `SELECT a.LIG_CODIGO_CT_PAGAR codigo, a.BAIXA_PARCIAL mvto_parcial, p.FILIAL filial, DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d') data_pgto,
			p.DOCUMENTO documento, p.VALOR valor, p.PARCIAL parcial, p.COMPETENCIA competencia, co.COD_BAIXA cod_baixa
			FROM contrato_adm_ct_pagar a
			INNER JOIN ordens_contrato_adm o ON o.ID_ORDEM = a.LIG_ID_ORDEM_ADM
			INNER JOIN ${ctx.FIN}.ct_pagar p ON p.CODIGO = a.LIG_CODIGO_CT_PAGAR
			LEFT JOIN ${ctx.FIN}.contas_mvtos co ON co.CT_PAGAR_RECEB = p.CODIGO AND co.PAGAR_RECEB = 'P'
			WHERE a.LIG_CODIGO_CT_PAGAR > 0 AND p.VALOR_PAGO <> 0 AND a.LIG_CODIGO_CT_PAGAR IN (:chaves)
			ORDER BY p.FILIAL, co.COD_BAIXA, p.DOCUMENTO, a.LIG_CODIGO_CT_PAGAR, a.ID_LIGACAO`, { chaves });
	const titulos = new Map();
	for (const r of linhas) {
		const codigo = int(r.codigo);
		const parcial = texto(r.mvto_parcial) === 'S' || texto(r.parcial) === 'S';
		const competencia = texto(r.competencia);
		const dados = {
			modulo: receber ? 'R' : 'P',
			codigo,
			cod_baixa: int(r.cod_baixa),
			filial: int(r.filial),
			documento: texto(r.documento),
			data_pgto: texto(r.data_pgto),
			valor: cent(r.valor),
			competencia_texto: competencia,
		};
		const atual = titulos.get(codigo);
		if (!atual) {
			titulos.set(codigo, { ...dados, parcial, baixas: new Set([dados.cod_baixa]) });
		} else {
			Object.assign(atual, dados);
			atual.parcial = atual.parcial || parcial;
			atual.baixas.add(dados.cod_baixa);
		}
	}
	return [...titulos.values()].map((t) => {
		// StrToInt(Copy(competencia, 4, 4)) e StrToInt(Copy(competencia, 1, 2))
		const mes = inteiro(t.competencia_texto.slice(0, 2));
		const ano = inteiro(t.competencia_texto.slice(3, 7));
		if (Number.isNaN(mes) || Number.isNaN(ano)) {
			throw new ErroRecalculo('invalido', `O título ${t.codigo} (${t.documento}) tem a competência "${t.competencia_texto}", fora do formato MM/AAAA; corrija o título antes de recalcular.`,
				{ titulo: t.codigo, competencia: t.competencia_texto });
		}
		return { ...t, exercicio: ano, mes };
	});
}

/** Por que um título do lote não volta na consulta do recálculo (texto conforme o módulo). */
const MOTIVOS_FORA = {
	sem_titulo: () => 'lançamento sem título (código 0)',
	titulo_excluido: (m) => `o título ${m === 'P' ? 'a pagar' : 'a receber'} não existe mais no financeiro`,
	sem_pagamento: () => 'o título não tem valor pago (baixa estornada)',
	sem_ligacao: (m) => (m === 'P'
		? 'o pagamento não está ligado a uma ordem de repasse da imobiliária (lançamento gerado pela integração do financeiro, que o recálculo não refaz)'
		: 'o recebimento não está ligado a uma ordem de locação da imobiliária (lançamento gerado pela integração do financeiro, que o recálculo não refaz)'),
};

/** Motivo de cada título que ficou fora do recálculo: [{ codigo, motivo }] (motivo: chave de MOTIVOS_FORA). */
async function motivosFora(ctx, modulo, chaves) {
	if (!chaves.length) return [];
	const pagar = modulo === 'P';
	const linhas = await consultar(ctx, `SELECT t.CODIGO codigo, t.VALOR_PAGO valor_pago,
		(SELECT COUNT(*) FROM ${pagar ? 'contrato_adm_ct_pagar' : 'locacao_ct_receb'} a
			INNER JOIN ${pagar ? 'ordens_contrato_adm o ON o.ID_ORDEM = a.LIG_ID_ORDEM_ADM' : 'ordens_locacao_parcelas o ON o.ID_ORDEM = a.LIG_ID_ORDEM_LOCACAO'}
			WHERE a.${pagar ? 'LIG_CODIGO_CT_PAGAR' : 'LIG_CODIGO_CT_RECEB'} = t.CODIGO) ligacoes
		FROM ${ctx.FIN}.${pagar ? 'ct_pagar' : 'ct_receb'} t WHERE t.CODIGO IN (:chaves)`, { chaves });
	const porCodigo = new Map(linhas.map((l) => [int(l.codigo), l]));
	return chaves.map((codigo) => {
		const t = porCodigo.get(codigo);
		let motivo = 'sem_ligacao';
		if (!(codigo > 0)) motivo = 'sem_titulo';
		else if (!t) motivo = 'titulo_excluido';
		else if (cent(t.valor_pago) === 0) motivo = 'sem_pagamento';
		return { codigo, motivo };
	});
}

/** Competências encerradas da empresa entre os períodos dados ([exercicio, mes]). */
async function competenciasEncerradas(ctx, filial, periodos) {
	const unicos = [...new Map(periodos.map(([e, m]) => [`${e}-${m}`, [int(e), int(m)]])).values()];
	if (!unicos.length) return [];
	const repl = { filial };
	const conds = unicos.map(([e, m], i) => {
		repl[`e${i}`] = e;
		repl[`m${i}`] = m;
		return `(EXERCICIO = :e${i} AND COMPETENCIA = :m${i})`;
	});
	const linhas = await consultar(ctx, `SELECT EXERCICIO exercicio, COMPETENCIA mes FROM contabil_competencia
		WHERE FILIAL = :filial AND STATUS = 'E' AND (${conds.join(' OR ')}) ORDER BY EXERCICIO, COMPETENCIA`, repl);
	return linhas.map((l) => mesAno(l.mes, l.exercicio));
}

/**
 * Recalcula os lançamentos do lote como o "Recalcular lote" do desktop, sem gravar.
 * @returns {{ lote, titulos, lancamentos, baixasParciais, baixasRemover, efeitos, total, avisos }}
 */
async function calcularRecalculo(idLote, { transaction } = {}) {
	const id = inteiro(idLote);
	if (!(id > 0)) throw new ErroRecalculo('invalido', 'Informe o número do lote.');
	const ctx = criarContexto(transaction);

	const [l] = await consultar(ctx, `SELECT ID_LOTE id, MODULO modulo, FILIAL filial, EXERCICIO exercicio, COMPETENCIA competencia,
		STATUS status, HISTORICO historico, TOTAL_LOTE total_lote, LIG_ID_CODBAIXA lig_id_codbaixa, LIG_ID_CHAVE lig_id_chave
		FROM contabil_lote WHERE ID_LOTE = :id`, { id });
	if (!l) throw new ErroRecalculo('nao_encontrado', `Lote ${id} não encontrado.`);
	const lote = {
		id: int(l.id),
		modulo: texto(l.modulo),
		filial: int(l.filial),
		exercicio: int(l.exercicio),
		competencia: int(l.competencia),
		status: texto(l.status),
		historico: texto(l.historico),
		total_atual: reais(cent(l.total_lote)),
		lig_id_codbaixa: int(l.lig_id_codbaixa),
		lig_id_chave: int(l.lig_id_chave),
	};
	if (lote.modulo === 'M' || lote.modulo === 'D') {
		throw new ErroRecalculo('manual', `O lote ${id} foi lançado manualmente: não é possível recalcular lançamentos gerados manualmente.`);
	}
	if (!['R', 'I', 'P'].includes(lote.modulo)) {
		throw new ErroRecalculo('invalido', `O lote ${id} é do módulo "${lote.modulo}", que não tem recálculo (só recebimentos, retorno bancário e pagamentos).`);
	}
	if (lote.status === 'E') {
		throw new ErroRecalculo('encerrado', `O lote ${id} está encerrado: estorne o encerramento da competência antes de recalcular.`);
	}
	const atuais = await consultar(ctx, `SELECT CHAVE_MVTO chave, EXERCICIO exercicio, COMPETENCIA competencia, STATUS status
		FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :id`, { id });
	if (!atuais.length) {
		throw new ErroRecalculo('sem_lancamentos', `O lote ${id} não tem lançamentos para recalcular. Gere de novo pelo recálculo por período, informando a data do recebimento ou pagamento.`);
	}
	if (atuais.some((a) => texto(a.status) === 'E')) {
		throw new ErroRecalculo('encerrado', `O lote ${id} tem lançamentos encerrados: estorne o encerramento da competência antes de recalcular.`);
	}
	const periodosAtuais = [[lote.exercicio, lote.competencia], ...atuais.map((a) => [a.exercicio, a.competencia])];
	let encerradas = await competenciasEncerradas(ctx, lote.filial, periodosAtuais);
	if (encerradas.length) {
		throw new ErroRecalculo('encerrado', `A competência ${encerradas.join(', ')} da empresa ${lote.filial} está encerrada: o lote ${id} não pode ser recalculado.`, { competencias: encerradas });
	}

	const chaves = [...new Set(atuais.map((a) => int(a.chave)))].sort((a, b) => a - b);
	const titulos = await titulosDoLote(ctx, lote.modulo, chaves);
	const encontrados = new Set(titulos.map((t) => t.codigo));
	const chavesSemTitulo = chaves.filter((c) => !encontrados.has(c));
	const titulosFora = await motivosFora(ctx, lote.modulo, chavesSemTitulo);
	for (const [motivo, descrever] of Object.entries(MOTIVOS_FORA)) {
		const lista = titulosFora.filter((f) => f.motivo === motivo).map((f) => f.codigo);
		if (lista.length) {
			avisar(ctx, 'titulo_fora_do_recalculo', `${lista.length > 1 ? 'Títulos' : 'Título'} ${lista.join(', ')}: ${descrever(lote.modulo)}. Os lançamentos ${lista.length > 1 ? 'deles' : 'dele'} não voltam no recálculo e sairiam do lote, como no desktop.`);
		}
	}

	const resumo = [];
	for (const t of titulos) {
		ctx.titulo = t;
		if (t.baixas.size > 1) {
			avisar(ctx, 'titulo_varias_baixas', `O título ${t.codigo} (${t.documento}) tem ${t.baixas.size} baixas no financeiro; vale a de código ${t.cod_baixa}, como no desktop.`);
		}
		if (t.modulo === 'R' && t.parcial && !ctx.baixas.removidos.has(t.codigo)) {
			ctx.baixas.removidos.add(t.codigo);
			ctx.baixasRemover.push({ lig_codigo_ct_receb: t.codigo });
		}
		const antes = ctx.lancamentos.length;
		if (t.modulo === 'R') await receber(ctx, t);
		else await pagar(ctx, t);
		const gerados = ctx.lancamentos.slice(antes);
		if (!gerados.length && !ctx.avisos.some((a) => a.titulo === t.codigo && a.codigo === 'titulo_sem_movimento')) {
			// Ex.: título só de extras (sem aluguel), que a rotina de baixa do desktop não lança — o lote veio do retorno bancário
			avisar(ctx, 'titulo_sem_lancamento', `Título ${t.codigo} (${t.documento}): o recálculo não gerou lançamento para ele `
				+ '(ex.: título só de extras, sem aluguel, que a rotina de baixa não lança); os lançamentos atuais dele sairiam do lote, como no desktop.');
		}
		resumo.push({
			modulo: t.modulo,
			codigo: t.codigo,
			cod_baixa: t.cod_baixa,
			filial: t.filial,
			documento: t.documento,
			data_pgto: t.data_pgto,
			competencia: mesAno(t.mes, t.exercicio),
			exercicio: t.exercicio,
			mes: t.mes,
			valor: reais(t.valor),
			parcial: t.parcial,
			lancamentos: gerados.length,
			total: reais(gerados.reduce((s, x) => s + cent(x.valor), 0)),
		});
	}
	ctx.titulo = null;

	encerradas = await competenciasEncerradas(ctx, lote.filial, ctx.lancamentos.map((x) => [x.exercicio, x.competencia]));
	if (encerradas.length) {
		throw new ErroRecalculo('encerrado', `O recálculo do lote ${id} lançaria na competência ${encerradas.join(', ')} da empresa ${lote.filial}, que está encerrada.`, { competencias: encerradas });
	}
	if (!ctx.lancamentos.length) {
		avisar(ctx, 'sem_resultado', `O recálculo do lote ${id} não gerou nenhum lançamento: gravar apagaria todos os lançamentos atuais do lote.`);
	}

	return {
		lote: { ...lote, chaves, chaves_sem_titulo: chavesSemTitulo, titulos_fora: titulosFora },
		titulos: resumo,
		lancamentos: ctx.lancamentos,
		baixasParciais: ctx.baixasParciais,
		baixasRemover: ctx.baixasRemover,
		efeitos: ctx.efeitos,
		total: reais(ctx.lancamentos.reduce((s, x) => s + cent(x.valor), 0)),
		avisos: ctx.avisos,
	};
}

// ------------------------------------------------------------------------------------------------ gravação

const MARCA_RECALCULO = ' Recalculado em ';
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Histórico do lote com só a data do último recálculo (antes cada recálculo acrescentava mais um), até 255 caracteres. */
function historicoRecalculado(historico, dataIso) {
	const atual = String(historico ?? '');
	const pos = atual.indexOf(MARCA_RECALCULO);
	const base = pos >= 0 ? atual.slice(0, pos) : atual;
	return `${base}${MARCA_RECALCULO}${dataIso.split('-').reverse().join('/')}`.slice(0, 255);
}

/** UPDATEs que o cálculo pode pedir (tabela e colunas fixas: nada vem de fora). */
const EFEITOS = {
	vincular_prenota: { tabela: 'contrato_adm_ct_pagar', valores: ['LIG_ID_PRENOTA'], onde: ['LIG_CODIGO_CT_PAGAR'] },
	ligar_taxa_adm: { tabela: 'mvto_contrato_adm', valores: ['LIG_ID_CONTROLE', 'PERC_TAXA_ADM'], onde: ['ID_CONTROLE'] },
};

const resumirLancamento = (l) => ({
	exercicio: int(l.exercicio),
	competencia: int(l.competencia),
	lig_id_debito: int(l.lig_id_debito),
	lig_id_credito: int(l.lig_id_credito),
	valor: reais(cent(l.valor)),
	historico: texto(l.historico),
	lig_id_historico: int(l.lig_id_historico),
	chave_mvto: int(l.chave_mvto),
	cod_baixa: int(l.cod_baixa),
	tipo_lancamento: texto(l.tipo_lancamento),
	documento: texto(l.documento),
});

/**
 * Grava o recálculo na transação recebida, como o desktop corrigido (commit c490c7f8c do newsax):
 *   1. confere de novo, com o lote travado (FOR UPDATE), que ele existe e não está encerrado (nem os lançamentos nem a
 *      competência do lote e dos lançamentos novos);
 *   2. aplica os efeitos na ordem do cálculo (pré-nota ligada ao título a pagar, taxa de administração ligada ao
 *      lançamento base);
 *   3. apaga as baixas parciais dos títulos de baixasRemover (só receber; no pagar não há baixa parcial);
 *   4. troca os lançamentos do lote pelos calculados, com o DOCUMENTO do título (ct_receb/ct_pagar) quando
 *      CHAVE_MVTO > 0 e o tipo é R ou P (o recálculo do desktop gravava o documento vazio);
 *   5. grava as baixas parciais calculadas (LIG_ID_LOTE = o lote);
 *   6. atualiza o lote: TOTAL_LOTE = soma dos lançamentos, DATA_ALTERACAO e DATA_RECALCULO = hoje e HISTORICO sem o
 *      " Recalculado em ..." anterior + " Recalculado em dd/mm/aaaa" (até 255).
 * Recálculo sem lançamentos: ErroRecalculo('sem_lancamentos') sem gravar nada (quem chama decide o que fazer com o lote;
 * o desktop o excluía). Devolve { antes, depois, total } com os lançamentos antigos e os novos resumidos.
 */
async function aplicarRecalculo(calculo, { transaction } = {}) {
	const id = int(calculo?.lote?.id);
	if (!(id > 0)) throw new ErroRecalculo('invalido', 'Recálculo sem o lote: calcule antes de gravar.');
	const lancamentos = calculo.lancamentos || [];
	if (!lancamentos.length) {
		const fora = (calculo.lote.titulos_fora || []).map((f) => `título ${f.codigo}: ${(MOTIVOS_FORA[f.motivo] || MOTIVOS_FORA.sem_ligacao)(calculo.lote.modulo)}`);
		throw new ErroRecalculo('sem_lancamentos', `O recálculo do lote ${id} não gerou nenhum lançamento; nada foi gravado.${fora.length ? ` Motivo: ${fora.join('; ')}.` : ''}`,
			{ titulos_fora: calculo.lote.titulos_fora || [] });
	}
	const ctx = criarContexto(transaction);
	const executar = (sql, replacements) => principal.query(sql, { replacements, transaction });

	// 1. Gravação simultânea (encerramento da competência, desktop): confere de novo com o lote travado
	const [lote] = await consultar(ctx, `SELECT ID_LOTE id, MODULO modulo, FILIAL filial, EXERCICIO exercicio, COMPETENCIA competencia,
		STATUS status, HISTORICO historico FROM contabil_lote WHERE ID_LOTE = :id FOR UPDATE`, { id });
	if (!lote) throw new ErroRecalculo('nao_encontrado', `Lote ${id} não encontrado.`);
	if (texto(lote.status) === 'E') throw new ErroRecalculo('encerrado', `O lote ${id} foi encerrado e não pode ser recalculado.`);
	const anteriores = await consultar(ctx, `SELECT ID_MVTO id, EXERCICIO exercicio, COMPETENCIA competencia, LIG_ID_DEBITO lig_id_debito,
		LIG_ID_CREDITO lig_id_credito, VALOR valor, HISTORICO historico, LIG_ID_HISTORICO lig_id_historico, CHAVE_MVTO chave_mvto,
		COD_BAIXA cod_baixa, TIPO_LANCAMENTO tipo_lancamento, DOCUMENTO documento, STATUS status
		FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :id ORDER BY ID_MVTO`, { id });
	if (anteriores.some((a) => texto(a.status) === 'E')) {
		throw new ErroRecalculo('encerrado', `O lote ${id} tem lançamentos encerrados e não pode ser recalculado.`);
	}
	const filial = int(lote.filial);
	const encerradas = await competenciasEncerradas(ctx, filial, [[lote.exercicio, lote.competencia],
		...anteriores.map((a) => [a.exercicio, a.competencia]), ...lancamentos.map((l) => [l.exercicio, l.competencia])]);
	if (encerradas.length) {
		throw new ErroRecalculo('encerrado', `A competência ${encerradas.join(', ')} da empresa ${filial} está encerrada: o lote ${id} não pode ser recalculado.`, { competencias: encerradas });
	}

	// 2. Efeitos do cálculo, na ordem (todos conferidos antes de gravar o primeiro)
	const efeitos = calculo.efeitos || [];
	for (const e of efeitos) {
		const regra = EFEITOS[e.tipo];
		const colunas = regra ? [...regra.valores.map((c) => e.valores?.[c]), ...regra.onde.map((c) => e.onde?.[c])] : [];
		if (!regra || e.tabela !== regra.tabela || colunas.some((v) => v === undefined || v === null)) {
			throw new ErroRecalculo('invalido', `Efeito do recálculo não reconhecido (${e.tipo}); nada foi gravado.`);
		}
	}
	for (const e of efeitos) {
		const regra = EFEITOS[e.tipo];
		const repl = {};
		regra.valores.forEach((c) => { repl[`v_${c}`] = e.valores[c]; });
		regra.onde.forEach((c) => { repl[`w_${c}`] = e.onde[c]; });
		await executar(`UPDATE ${regra.tabela} SET ${regra.valores.map((c) => `${c} = :v_${c}`).join(', ')}
			WHERE ${regra.onde.map((c) => `${c} = :w_${c}`).join(' AND ')}`, repl);
	}

	// 3. Baixas parciais dos títulos a receber parciais (de qualquer lote, como o desktop)
	const receber = ['R', 'I'].includes(texto(lote.modulo));
	const remover = receber ? [...new Set((calculo.baixasRemover || []).map((b) => int(b.lig_codigo_ct_receb)).filter((c) => c > 0))] : [];
	if (remover.length) await executar('DELETE FROM contabil_mvto_baixa WHERE LIG_CODIGO_CT_RECEB IN (:remover)', { remover });

	// 4. Lançamentos: os antigos saem, os calculados entram com o documento do título
	const documentos = new Map();
	const documento = async (tipo, chave) => {
		if (!(chave > 0) || (tipo !== 'R' && tipo !== 'P')) return '';
		const k = `${tipo}:${chave}`;
		if (!documentos.has(k)) {
			const [t] = await consultar(ctx, `SELECT DOCUMENTO documento FROM ${ctx.FIN}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} WHERE CODIGO = :chave`, { chave });
			documentos.set(k, t ? texto(t.documento).slice(0, 100) : '');
		}
		return documentos.get(k);
	};
	// Os lançamentos são recriados: guarda em que lote de exportação os antigos foram
	await envios.registrar({ lote: id }, transaction);
	await executar('DELETE FROM contabil_lote_mvto WHERE LIG_ID_LOTE = :id', { id });
	const gravados = [];
	for (const l of lancamentos) {
		const linha = {
			lote: id,
			exercicio: int(l.exercicio),
			competencia: int(l.competencia),
			debito: int(l.lig_id_debito),
			valor: reais(cent(l.valor)),
			historico: texto(l.historico),
			credito: int(l.lig_id_credito),
			chave: int(l.chave_mvto),
			documento: await documento(texto(l.tipo_lancamento), int(l.chave_mvto)),
			cod_baixa: int(l.cod_baixa),
			tipo: texto(l.tipo_lancamento),
			lig_id_historico: int(l.lig_id_historico),
			servico: int(l.lig_id_servico),
			ordem: int(l.lig_id_ordem),
		};
		await executar(`INSERT INTO contabil_lote_mvto (LIG_ID_LOTE, EXERCICIO, COMPETENCIA, DEB_CRE, LIG_ID_DEBITO, VALOR, HISTORICO, STATUS,
			LIG_ID_CREDITO, CHAVE_MVTO, DOCUMENTO, COD_BAIXA, TIPO_LANCAMENTO, LIG_ID_HISTORICO, LOTE_EXPORTACAO, LIG_ID_SERVICO, LIG_ID_ORDEM)
			VALUES (:lote, :exercicio, :competencia, 'D', :debito, :valor, :historico, 'A', :credito, :chave, :documento, :cod_baixa, :tipo,
			:lig_id_historico, 0, :servico, :ordem)`, linha);
		gravados.push({ ...l, documento: linha.documento });
	}

	// 5. Baixas parciais calculadas
	for (const b of receber ? calculo.baixasParciais || [] : []) {
		await executar(`INSERT INTO contabil_mvto_baixa (LIG_ID_LOTE, LIG_ID_MVTO_LOCA, LIG_ID_SERVICO, TIPO_LANCAMENTO, VALOR_UTILIZADO, LIG_CODIGO_CT_RECEB)
			VALUES (:lote, :mvto, :servico, :tipo, :valor, :titulo)`, {
			lote: id, mvto: int(b.lig_id_mvto_loca), servico: int(b.lig_id_servico), tipo: texto(b.tipo_lancamento),
			valor: reais(cent(b.valor_utilizado)), titulo: int(b.lig_codigo_ct_receb),
		});
	}

	// 6. O lote
	const total = reais(lancamentos.reduce((s, l) => s + cent(l.valor), 0));
	const data = hoje();
	await executar(`UPDATE contabil_lote SET TOTAL_LOTE = :total, DATA_ALTERACAO = :data, DATA_RECALCULO = :data, HISTORICO = :historico
		WHERE ID_LOTE = :id`, { total, data, historico: historicoRecalculado(texto(lote.historico), data), id });

	return { antes: anteriores.map(resumirLancamento), depois: gravados.map(resumirLancamento), total };
}

module.exports = {
	ErroRecalculo,
	calcularRecalculo,
	aplicarRecalculo,
	_internos: { buscaTroca, texto, cent, reais, historicoRecalculado },
};
