const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const ordens = require('./ordem_repasse');
const calc = require('./ordem_locacao_calculo');
const prenota = require('./ordem_repasse_prenota');

/*
 * Imobiliária > Ordens de Faturamento > Repasse: faturamento PRÉVIO (456.06) e DEFINITIVO (456.07) da ordem, com o mesmo
 * resultado do SAX desktop (IMOBILIARIA/forms_consulta/u_consultaOrdensContratoAdm.pas btnFaturarClick, FaturarGarantidos,
 * FaturarDecimoTerceiro, FaturarRecebidos, FaturarDecimoTodos, FaturarRepasseLuvas, FaturarRepasseFaturLoja, RepasseExtras,
 * FaturarExtras, FaturarRepasseCancelados, GerarPreNotaServico, GerarFinanceiroContasPagarAluguel e GerarContasPagarExtras;
 * data_module/u_dm_ordensRepasse.pas GravarMovimentoContratoAdm, GravarContasAPagar, GravarContasAReceber, CalculoImposto2026
 * e o SQL dos datasets). Fonte conferido: C:\Sax develop cf102c630 (23/11/2026), já com as correções recentes (juros e multa
 * pela parte do proprietário, garantidos só repassam extras/fat. loja/Res Sperata com a opção da ordem e REPASSAR = 'S',
 * IR do faturamento de loja uma vez por proprietário, repasse sem taxa somando todos os movimentos).
 *
 * As consultas são as do desktop (mesmo SQL e mesma ordem de leitura); as contas usam o RoundTo e a aritmética da FPU do
 * faturamento de aluguel (ordem_locacao_calculo.js). Pré-nota: ordem_repasse_prenota.js.
 *
 * Diferenças em relação ao desktop:
 *   - tudo numa transação só (principal, financeiro e público ficam no mesmo servidor); trava da ordem (SELECT ... FOR UPDATE)
 *     contra dois faturamentos simultâneos; o log do desktop (tabela log) volta em `logs` para quem chama gravar depois do commit;
 *   - onde o desktop pergunta no meio do cálculo, a web não pergunta: percentual da taxa digitado quando não há contrato com
 *     repasse para o proprietário (InputBox) e "taxa zero, deseja continuar?" do aluguel garantido fazem o faturamento ser
 *     recusado (422) com a lista do que falta, sem gravar nada; "outra ordem já faturada hoje" pede `confirmar: true` (409);
 *   - mensagens que o desktop só mostrava (título estornado, taxa zero, proprietário sem cliente na prévia) voltam em `avisos`;
 *   - o mesmo título/movimento não é repassado duas vezes na mesma execução (ex.: o 13º que aparece em "13º recebido" e em
 *     "Títulos recebidos"; repasse diverso de duas parcelas garantidas do mesmo proprietário na prévia; linha repetida pela junção
 *     com mais de um contrato): é processado uma vez e volta um aviso;
 *   - RF/RE/RR já pagos no "repasse sem taxa" (GerarFinanceiroContasPagarAluguel, ramo B) não entram de novo no título de extras
 *     (GerarContasPagarExtras): os extras (EX) do proprietário continuam; o resto é pulado com aviso;
 *   - dados da nota (transação, série, plano, empresa) vêm no corpo, validados como a tela "Dados adicionais" do desktop; a
 *     transação é o código inteiro (o desktop lia só os 3 primeiros caracteres do combo);
 *   - títulos novos com DATA_PGTO 0000-00-00 e COD_CAIXA 0, TIPO_EQUIFAX da empresa da ordem (o desktop usava a empresa logada),
 *     como o faturamento de aluguel.
 * Mantidos como no desktop (ver o relatório da conferência): AtualizarLigacoes não altera nada (WHERE contraditório); a taxa do Res
 * Sperata sai duas vezes do TOTAL_VALOR (RR já líquido e TA subtraído no total); o desconto do título é o do primeiro movimento
 * (ValorDescontoNaParcela) para todos os coproprietários; RepasseExtras pula extras sem título baixado; o 13º não verifica o
 * pagamento do título; GerarContasPagarExtras roda conforme o último proprietário percorrido no ramo dos títulos com pré-nota.
 */

const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;

const consultar = (t, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
const executar = (t, sql, replacements = {}) => principal.query(sql, { replacements, transaction: t });
async function inserir(t, sql, replacements = {}) {
	const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, transaction: t });
	return Number(id) || 0;
}

const { ErroOrdem } = ordens;
const num = (v) => Number(v) || 0;
const int = (v) => Math.trunc(Number(v) || 0);
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? ''));
const hojeLocal = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const DATA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
/** Data como o Delphi grava (TDate 0 = 30/12/1899). */
const dataGravar = (d) => {
	const s = String(d ?? '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith('0000') ? s : '1899-12-30';
};
/** Data vazia do Delphi: nula, zerada ou 30/12/1899. */
const dataVazia = (d) => dataGravar(d) === '1899-12-30';
/** MonthOf do Delphi (data vazia = 0 = 30/12/1899, mês 12). */
const mesDe = (d) => Number(dataGravar(d).slice(5, 7));
const soma = (a, b) => calc.paraDouble(calc.x87.soma(a, b));
const sub = (a, b) => calc.paraDouble(calc.x87.sub(a, b));
/** RoundTo((base * percentual) / 100, -2) com as contas na FPU. */
const taxaDe = (base, perc) => calc.roundTo2(calc.x87.div(calc.x87.mul(base, perc), 100));
const fmt = calc.fmt;

/** Lista dos 8 tipos que geram pré-nota e pedem os dados da nota. */
const TIPOS_NOTA = ['CONSIDERAR_ALUGUEL_GARANTIDO', 'CONSIDERAR_TITULOS', 'DECIMO_TERCEIRO', 'DECIMO_TODOS', 'REPASSAR_LUVAS', 'REPASSAR_CANCELADOS',
	'REPASSAR_EXTRAS', 'REPASSAR_FATURLOJA'];
const TODOS_TIPOS = [...TIPOS_NOTA, 'CONSIDERAR_EXTRAS'];

// ------------------------------------------------------------------ SQL do desktop (data module)

const LR_CAMPOS = (extras) => `M.REPASSAR, LR.LIG_ID_ORDEM_LOCACAO, LR.LIG_ID_ORDEM_CONTRATO_ADM, LR.LIG_CODIGO_CT_RECEB, LR.SITUACAO_REPASSE,
	LR.LIG_ID_MVTO_LOCA, LR.DECIMO, R.FILIAL, R.DOCUMENTO, R.CLIENTE, ${DATA('R.DATA_LANCAMENTO')} AS DATA_LANCAMENTO, ${DATA('R.DATA_PGTO')} AS DATA_PGTO,
	M.LIG_ID_LOCACAO, M.PARCELA, M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, If(M.TIPO_IMOVEL = 'B', B.NUMERO, S.IDENTIFICACAO) As N_NOME_IMOVEL,
	M.VALOR_ALUGUEL, M.VALOR as VALOR_REPASSE, ${extras} M.TIPO_LANCAMENTO, M.LIG_ID_PROPRIETARIO, M.EXERCICIO, M.COMPETENCIA,
	C.NOME AS N_RAZAO_SOCIAL_CLIENTE, C.CPF AS N_CPF_CLIENTE, C.FIS_JUR AS N_FIS_JUR_LOCATARIO,
	F.RAZAO_SOCIAL AS N_RAZAO_SOCIAL_PROPRIETARIO, F.CNPJ AS N_CNPJ_PROPRIETARIO, F.FIS_JUR AS N_FIS_JUR_PROPRIETARIO`;
const LR_JOINS = () => `From locacao_ct_receb LR
	Left join ${FIN()}.ct_receb R on R.CODIGO = LR.LIG_CODIGO_CT_RECEB
	Join mvto_locacoes M on M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA And M.DECIMO = LR.DECIMO
	LEFT Join contrato_adm A on A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL
	Left Join boxes B on B.ID_BOX = M.LIG_ID_IMOVEL And M.TIPO_IMOVEL = 'B'
	Left Join box_subbox S on S.ID_SUBBOX = M.LIG_ID_IMOVEL And M.TIPO_IMOVEL = 'S'
	Left join ${PUB()}.cad_clie C on C.CODIGO = R.CLIENTE
	Left join ${PUB()}.cad_forn F on F.CODIGO = M.LIG_ID_PROPRIETARIO`;
const MIN_LIGACAO = (comBaixaParcial) => `LR.ID_LIGACAO = (Select Min(LR2.ID_LIGACAO) From locacao_ct_receb LR2
	Where LR2.LIG_CODIGO_CT_RECEB <=> LR.LIG_CODIGO_CT_RECEB And LR2.LIG_ID_MVTO_LOCA = LR.LIG_ID_MVTO_LOCA
	And LR2.LIG_ID_ORDEM_CONTRATO_ADM = LR.LIG_ID_ORDEM_CONTRATO_ADM And LR2.DECIMO = LR.DECIMO${comBaixaParcial ? ' And LR2.BAIXA_PARCIAL = LR.BAIXA_PARCIAL' : ''})`;

// sqlConsultaRecebidos
const SQL_RECEBIDOS = () => `Select DISTINCT ${LR_CAMPOS('R.VALOR_PAGO, R.JUROS, R.VALOR_MULTA,')} ${LR_JOINS()}
	Where LR.LIG_CODIGO_CT_RECEB <> 0 And LR.BAIXA_PARCIAL = 'N' AND M.REPASSAR = 'S' AND A.ALUGUEL_GARANTIDO = 'N'
	And LR.LIG_ID_ORDEM_CONTRATO_ADM = :ordem AND M.TIPO_LANCAMENTO = 'P' And ${MIN_LIGACAO(true)}
	Order by R.DOCUMENTO`;
// sqlConsultaDecimos
const SQL_DECIMOS = () => `Select DISTINCT ${LR_CAMPOS('R.VALOR_PAGO, R.JUROS, R.VALOR_MULTA,')} ${LR_JOINS()}
	Where LR.LIG_CODIGO_CT_RECEB <> 0 And LR.BAIXA_PARCIAL = 'N' AND M.REPASSAR = 'S' AND M.DECIMO = 'S'
	And LR.LIG_ID_ORDEM_CONTRATO_ADM = :ordem AND M.TIPO_LANCAMENTO = 'P' And ${MIN_LIGACAO(true)}
	Order by R.DOCUMENTO`;
// sqlConsultaDecimoTodos (sem ORDER BY no desktop)
const SQL_DECIMO_TODOS = () => `Select DISTINCT ${LR_CAMPOS('')} ${LR_JOINS()}
	Where LR.LIG_CODIGO_CT_RECEB <> 0 And LR.LIG_ID_ORDEM_CONTRATO_ADM = :ordem AND LR.DECIMO = 'S' And ${MIN_LIGACAO(false)}`;
// sqlConsultaAluguelGarantido
const SQL_GARANTIDOS = () => `Select DISTINCT M.REPASSAR, LR.LIG_ID_ORDEM_CONTRATO_ADM, COALESCE(LR.LIG_CODIGO_CT_RECEB, M.LIG_CODIGO_CT_RECEB) as LIG_CODIGO_CT_RECEB,
		LR.SITUACAO_REPASSE, LR.LIG_ID_MVTO_LOCA, LR.LIG_ID_ORDEM_LOCACAO, R.FILIAL, R.DOCUMENTO, R.CLIENTE, ${DATA('R.DATA_PGTO')} AS DATA_PGTO,
		M.LIG_ID_LOCACAO, M.PARCELA, M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, If(M.TIPO_IMOVEL = 'B', B.NUMERO, S.IDENTIFICACAO) As N_NOME_IMOVEL,
		M.VALOR as VALOR_REPASSE, M.TIPO_LANCAMENTO, M.LIG_ID_PROPRIETARIO, M.EXERCICIO, M.COMPETENCIA, M.DECIMO, M.VALOR_ALUGUEL,
		${DATA('M.DATA_LANCAMENTO')} as DATA_MVTO, A.ALUGUEL_GARANTIDO, C.NOME AS N_RAZAO_SOCIAL_CLIENTE, C.CPF AS N_CPF_CLIENTE,
		C.FIS_JUR AS N_FIS_JUR_LOCATARIO, F.RAZAO_SOCIAL AS N_RAZAO_SOCIAL_PROPRIETARIO, F.CNPJ AS N_CNPJ_PROPRIETARIO, F.FIS_JUR AS N_FIS_JUR_PROPRIETARIO
	From locacao_ct_receb LR
	Left Join mvto_locacoes M on M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA
	Inner join ${FIN()}.ct_receb R on R.CODIGO = if(LR.LIG_CODIGO_CT_RECEB is null, M.LIG_CODIGO_CT_RECEB, LR.LIG_CODIGO_CT_RECEB)
	Left Join contrato_adm A on A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL
	Left Join contrato_adm_repasse AR on AR.LIG_ID_CONTRATO = A.ID_CONTRATO
	Left Join boxes B on B.ID_BOX = M.LIG_ID_IMOVEL And M.TIPO_IMOVEL = 'B'
	Left Join box_subbox S on S.ID_SUBBOX = M.LIG_ID_IMOVEL And M.TIPO_IMOVEL = 'S'
	Left join ${PUB()}.cad_clie C on C.CODIGO = R.CLIENTE
	Left join ${PUB()}.cad_forn F on F.CODIGO = M.LIG_ID_PROPRIETARIO
	Left Join locacoes L on L.ID_LOCACAO = M.LIG_ID_LOCACAO
	Where if(LR.LIG_CODIGO_CT_RECEB is null, M.LIG_CODIGO_CT_RECEB, LR.LIG_CODIGO_CT_RECEB) <> 0
	And LR.DECIMO = 'N' AND A.ALUGUEL_GARANTIDO = 'S' And LR.LIG_ID_ORDEM_CONTRATO_ADM = :ordem
	AND M.TIPO_LANCAMENTO = 'P' AND M.REPASSAR = 'S' And AR.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO And ${MIN_LIGACAO(false)}
	Order by R.DOCUMENTO`;
// qryExtras
const SQL_EXTRAS_CONTRATO = () => `Select A.ID_CONTROLE, A.LIG_ID_CONTRATO, A.LIG_ID_SERVICO, A.DEB_CRE, A.SOMA_BASE_IR, A.LIG_ID_MVTO_ADM, A.LIG_ID_IMOVEL,
		A.TIPO_IMOVEL, A.VALOR_EXTRA, B.LIG_ID_LOCACAO, C.APLICACAO AS N_NOME_SERVICO
	From contrato_adm_extras A
	Left join locacao_imoveis B ON B.LIG_ID_IMOVEL = A.LIG_ID_IMOVEL
	Left join ${PUB()}.cad_serv C on C.CODIGO = A.LIG_ID_SERVICO
	Where A.SITUACAO IN ('A', 'P') and A.LIG_ID_ORDEM_ADM = :ordem And A.LIG_ID_PROPRIETARIO = :proprietario And B.LIG_ID_LOCACAO = :locacao
	Order by A.LIG_ID_SERVICO`;
// qryRepasseDiversos
const PARTE_DIVERSOS = (tabela, tipo) => `Select DISTINCT E.REPASSAR, A.EXERCICIO, A.COMPETENCIA, A.TIPO_LANCAMENTO, A.LIG_ID_SERVICO, A.SOMA_BASE_IR,
		A.LIG_ID_LOCACAO, A.LIG_ID_PROPRIETARIO, A.DEB_CRE, A.SITUACAO_REPASSE, A.VALOR, A.LIG_ID_ORDEM, S.APLICACAO AS N_NOME_SERVICO
	from mvto_locacoes A
	left join ${tabela} E on E.LIG_ID_LOCACAO = A.LIG_ID_LOCACAO AND E.LIG_ID_ORDEM = A.LIG_ID_ORDEM
	Left join ${PUB()}.cad_serv S on S.CODIGO = A.LIG_ID_SERVICO
	WHERE A.ID_CONTROLE > 0 AND A.TIPO_LANCAMENTO IN ('${tipo}') AND A.LIG_ID_ORDEM_ADM = :ordem AND A.LIG_ID_PROPRIETARIO = :proprietario
	AND A.LIG_ID_LOCACAO = :locacao AND A.SITUACAO_REPASSE <> 'F' AND E.LIG_ID_ORDEM = A.LIG_ID_ORDEM AND A.LIG_ID_ORDEM = :ordemLocacao`;
const SQL_DIVERSOS = () => `${PARTE_DIVERSOS('locacao_extras', 'E')} UNION ALL ${PARTE_DIVERSOS('locacao_faturloja', 'F')} UNION ALL ${PARTE_DIVERSOS('locacao_luvas', 'R')}`;
// sqlConsultaRepasseExtra
const PARTE_REPASSE_EXTRA = (comTitulo) => `Select DISTINCT M.EXERCICIO, M.COMPETENCIA, M.LIG_ID_ORDEM, M.TIPO_LANCAMENTO, M.ID_CONTROLE As CONTROLE_MVTO,
		M.LIG_ID_LOCACAO, M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, M.SITUACAO_REPASSE, M.LIG_ID_MVTO_ADM, M.LIG_ID_SERVICO, M.PERC_TAXA_ADM, M.VALOR,
		M.VALOR_ALUGUEL, M.LIG_ID_ORDEM_ADM, M.LIG_ID_PROPRIETARIO, A.LIG_ID_FILIAL, A.ALUGUEL_GARANTIDO, L.LIG_ID_LOCATARIO,
		${comTitulo ? 'LR.LIG_CODIGO_CT_RECEB, LR.LIG_ID_MVTO_REPASSE' : '0 As LIG_CODIGO_CT_RECEB, 0 As LIG_ID_MVTO_REPASSE'},
		If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) AS N_NOME_IMOVEL, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ AS CNPJ_PROP,
		C.NOME AS N_NOME_LOCATARIO, C.CPF AS CNPJ_CLIE,
		${comTitulo ? `Coalesce(R.DOCUMENTO, 'Embutido no Repasse') as DOCUMENTO, ${DATA('R.DATA_PGTO')} AS DATA_PGTO` : "'' As DOCUMENTO, '0000-00-00' As DATA_PGTO"},
		S.APLICACAO AS N_NOME_SERVICO
	From mvto_locacoes M
	Join contrato_adm A on A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL
	Join locacoes L on L.ID_LOCACAO = M.LIG_ID_LOCACAO
	${comTitulo ? 'Left Join locacao_ct_receb LR on LR.LIG_ID_MVTO_LOCA = M.ID_CONTROLE' : ''}
	Left Join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
	Left Join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
	Left join ${PUB()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
	Left join ${PUB()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
	${comTitulo ? `Left join ${FIN()}.ct_receb R ON R.CODIGO = LR.LIG_CODIGO_CT_RECEB` : ''}
	Left join ${PUB()}.cad_serv S ON S.CODIGO = M.LIG_ID_SERVICO
	Where M.TIPO_LANCAMENTO = '${comTitulo ? 'EX' : 'E'}' And M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem`;
const SQL_REPASSE_EXTRA = () => `${PARTE_REPASSE_EXTRA(true)} UNION ALL ${PARTE_REPASSE_EXTRA(false)}`;
// sqlConsultaRepasseLuvas
const SQL_LUVAS = () => `Select DISTINCT M.TIPO_LANCAMENTO, M.ID_CONTROLE As CONTROLE_MVTO, M.PARCELA, M.EXERCICIO, M.COMPETENCIA, M.LIG_ID_LOCACAO, M.LIG_ID_ORDEM,
		M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, M.SITUACAO_REPASSE, M.LIG_ID_MVTO_ADM, M.LIG_ID_SERVICO, M.VALOR, M.VALOR_ALUGUEL, M.LIG_ID_ORDEM_ADM,
		M.LIG_ID_PROPRIETARIO, A.LIG_ID_FILIAL, A.ALUGUEL_GARANTIDO, L.LIG_ID_LOCATARIO, LR.LIG_CODIGO_CT_RECEB, LR.LIG_ID_MVTO_REPASSE,
		If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) AS N_NOME_IMOVEL, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ AS CNPJ_PROP,
		C.NOME AS N_NOME_LOCATARIO, C.CPF AS CNPJ_CLIE, R.DOCUMENTO
	From mvto_locacoes M
	Join contrato_adm A on A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL
	Join locacoes L on L.ID_LOCACAO = M.LIG_ID_LOCACAO
	Left Join locacao_ct_receb LR on LR.LIG_ID_MVTO_LOCA = M.ID_CONTROLE
	Left Join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
	Left Join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
	Left join ${PUB()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
	Left join ${PUB()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
	Join ${FIN()}.ct_receb R ON R.CODIGO = LR.LIG_CODIGO_CT_RECEB
	Where M.TIPO_LANCAMENTO = 'R' And M.REPASSAR = 'S' And R.PARCIAL = 'N' And M.LIG_ID_ORDEM_ADM = :ordem
	And A.ID_CONTRATO = (Select A2.ID_CONTRATO From contrato_adm A2 Where A2.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A2.TIPO_IMOVEL = M.TIPO_IMOVEL
		Order by (A2.ATIVO = 'True') desc, A2.ID_CONTRATO desc Limit 1)
	And LR.ID_LIGACAO = (Select Min(LR2.ID_LIGACAO) From locacao_ct_receb LR2 Where LR2.LIG_ID_MVTO_LOCA = M.ID_CONTROLE And LR2.LIG_CODIGO_CT_RECEB = LR.LIG_CODIGO_CT_RECEB)`;
// sqlConsultaCancelados
const SQL_CANCELADOS = () => `Select DISTINCT M.TIPO_LANCAMENTO, M.ID_CONTROLE As CONTROLE_MVTO, M.PARCELA, M.EXERCICIO, M.COMPETENCIA, M.LIG_ID_LOCACAO, M.LIG_ID_ORDEM,
		M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, M.SITUACAO_REPASSE, M.LIG_ID_MVTO_ADM, M.LIG_ID_SERVICO, R.VALOR_ORIGINAL as VALOR, M.VALOR_ALUGUEL,
		M.LIG_ID_ORDEM_ADM, M.LIG_ID_PROPRIETARIO, A.LIG_ID_FILIAL, A.ALUGUEL_GARANTIDO, L.LIG_ID_LOCATARIO, LR.LIG_CODIGO_CT_RECEB, LR.LIG_ID_MVTO_REPASSE,
		If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) AS N_NOME_IMOVEL, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ AS CNPJ_PROP,
		C.NOME AS N_NOME_LOCATARIO, C.CPF AS CNPJ_CLIE, R.DOCUMENTO, R.JUROS, R.VALOR_MULTA
	From mvto_locacoes M
	Join contrato_adm A on A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL
	Join locacoes L on L.ID_LOCACAO = M.LIG_ID_LOCACAO
	Join locacao_ct_receb LR on LR.LIG_ID_MVTO_LOCA = M.ID_CONTROLE
	Left Join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
	Left Join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
	Left join ${PUB()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
	Left join ${PUB()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
	Join ${FIN()}.ct_receb R ON R.CODIGO = LR.LIG_CODIGO_CT_RECEB
	Where M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem And LR.PARCELA_CANCELAMENTO = 'S'`;

// ------------------------------------------------------------------ contexto de uma execução

const ordemId = (c) => int(c.o.ID_ORDEM);
const sufixo = (c) => ` Ordem Repasse ${ordemId(c)}`;
const referencia = (c) => calc.mesAno(c.o.DATA_REFER_FATUR);

/** Consulta guardada na execução (cadastros que não mudam durante o faturamento). */
async function guardado(c, chave, buscar) {
	if (!c.cache.has(chave)) c.cache.set(chave, await buscar());
	return c.cache.get(chave);
}

/** Marca o título/movimento como repassado nesta execução; false (e aviso) se já foi. */
function primeiraVez(c, chave, descricao) {
	if (c.processados.has(chave)) {
		c.avisos.push(`${descricao} já foi repassado nesta ordem por outro tipo de item e não foi repassado de novo.`);
		return false;
	}
	c.processados.add(chave);
	return true;
}

/** Tabelas do IR (redução e alíquotas) vigentes na data (período inicial = final = a data, como o desktop chama). */
const tabelasIR = (c, data) => guardado(c, `ir:${dataGravar(data)}`, async () => {
	const d = dataGravar(data);
	const [r] = await consultar(c.t, `Select ID, VALOR_REDUCAO, INDICE_REDUCAO From tabela_reducao Where VIGENCIA_INICIAL <= :d and VIGENCIA_FINAL >= :d
		order by VIGENCIA_INICIAL desc, ID desc limit 1`, { d });
	let reducao = null;
	if (r) {
		const faixas = await consultar(c.t, 'Select FAIXA, REND_TRIBUTAVEL_INICIAL, REND_TRIBUTAVEL_FINAL, DEDUCAO, ALIQUOTA From tabela_reducao_faixas Where TABELA = :tabela order by FAIXA',
			{ tabela: int(r.ID) });
		reducao = { valor: num(r.VALOR_REDUCAO), indice: num(r.INDICE_REDUCAO), faixas: faixas.map((f) => ({ final: num(f.REND_TRIBUTAVEL_FINAL), deducao: num(f.DEDUCAO) })) };
	}
	const [i] = await consultar(c.t, 'Select ID_TABELA From tabela_irpf Where DATA_VIGENCIA_INICIAL <= :d and DATA_VIGENCIA_FINAL >= :d', { d });
	let irpf = null;
	if (i) {
		const faixas = await consultar(c.t, 'Select FAIXA, VALOR_INICIAL, VALOR_FINAL, ALIQUOTA, DEDUCAO From tabela_irpf_faixas Where LIG_ID_TABELA = :tabela Order by FAIXA',
			{ tabela: int(i.ID_TABELA) });
		irpf = { id: int(i.ID_TABELA), faixas: faixas.map((f) => ({ faixa: int(f.FAIXA), inicial: num(f.VALOR_INICIAL), final: num(f.VALOR_FINAL), aliquota: num(f.ALIQUOTA), deducao: num(f.DEDUCAO) })) };
	}
	return { reducao, irpf };
});
const calcularIR = async (c, data, base) => calc.calcularImposto2026(base, await tabelasIR(c, data)).valor;

/** GravarMovimentoContratoAdm: inclui o lançamento em mvto_contrato_adm e devolve o ID_CONTROLE. */
async function gravarMovimento(c, m) {
	const id = await inserir(c.t, `Insert into mvto_contrato_adm (EXERCICIO, COMPETENCIA, LIG_ID_CONTRATO, LIG_ID_PROPRIETARIO, LIG_ID_SERVICO, LIG_ID_ORDEM_ADM,
			PARCELA, LIG_ID_LOCACAO, LIG_ID_ORDEM_LOCACAO, VALOR, DEB_CRE, OBSERVACAO, TIPO_LANCAMENTO, DATA_LANCAMENTO, VENCIMENTO, DEFINITIVO,
			LIG_ID_IMOVEL, TIPO_IMOVEL, ALUGUEL_GARANTIDO, LIG_CODIGO_CT_RECEB_GERADOR, BASE_CALCULO_IR, VALOR_ALUGUEL, VALOR_DESCONTO, DECIMO,
			TAXA_TIPO_LANCAMENTO, LIG_ID_CONTROLE, PERC_TAXA_ADM)
		Values (:ano, :mes, :contrato, :proprietario, :servico, :ordem, :parcela, :locacao, :ordemLocacao, :valor, :debCre, :observacao, :tipo,
			:dataLancamento, :vencimento, :definitivo, :imovel, :tipoImovel, :garantido, :titulo, :base, :aluguel, :desconto, :decimo, :taxaTipo,
			:controle, :perc)`, {
		ano: c.ano, mes: c.mes, contrato: int(m.contrato), proprietario: int(m.proprietario), servico: int(m.servico), ordem: ordemId(c),
		parcela: int(m.parcela), locacao: int(m.locacao), ordemLocacao: int(m.ordemLocacao), valor: calc.dec2s(m.valor), debCre: m.debCre,
		observacao: m.observacao, tipo: m.tipo, dataLancamento: dataGravar(c.o.DATA_LANCAMENTO), vencimento: dataGravar(c.o.DATA_VENCIMENTO),
		definitivo: c.def, imovel: int(m.imovel), tipoImovel: txt(m.tipoImovel), garantido: txt(m.garantido), titulo: int(m.titulo),
		base: calc.dec2s(m.base), aluguel: calc.dec2s(m.aluguel), desconto: calc.dec2s(m.desconto), decimo: txt(m.decimo), taxaTipo: m.taxaTipo || '',
		controle: int(m.controle), perc: calc.dec2s(m.perc || 0),
	});
	c.lancamentos.push({ id, tipo: m.tipo });
	return id;
}

const atualizarLigacao = (c, titulo, mvto, id) => executar(c.t, `Update locacao_ct_receb Set SITUACAO_REPASSE = :sit, LIG_ID_MVTO_REPASSE = :id
	Where LIG_ID_ORDEM_CONTRATO_ADM = :ordem And LIG_CODIGO_CT_RECEB = :titulo And LIG_ID_MVTO_LOCA = :mvto`,
{ sit: c.sit, id, ordem: ordemId(c), titulo: int(titulo), mvto: int(mvto) });

/** ValorDescontoNaParcela: desconto do primeiro movimento "P" ligado ao título (sem ordem, como o desktop). */
async function descontoNaParcela(c, titulo) {
	const [l] = await consultar(c.t, `Select M.VALOR_DESCONTO From locacao_ct_receb C
		Left join mvto_locacoes M on M.ID_CONTROLE = C.LIG_ID_MVTO_LOCA
		Inner join locacao_parcelas P on P.PARCELA = M.PARCELA AND P.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL
		Where C.LIG_CODIGO_CT_RECEB = :titulo And M.TIPO_LANCAMENTO = 'P' Limit 1`, { titulo: int(titulo) });
	return l ? num(l.VALOR_DESCONTO) : 0;
}

/** Contrato do proprietário na locação (Recebidos, 13º, 13º de todos, garantidos): o de maior ID com repasse para ele. */
async function contratoDaLocacao(c, locacao, proprietario, exigirRepasse = true) {
	const [l] = await consultar(c.t, `Select C.ID_CONTRATO, C.ATIVO, C.ALUGUEL_GARANTIDO, Coalesce(D.PERC_TAXA_ADM, 0) as PERC_TAXA_ADM, B.TAXA_DECIMO_PERC
		From locacao_imoveis A
		Left join box_socios B on B.LIG_ID_BOX = A.LIG_ID_IMOVEL
		Left join contrato_adm C on C.LIG_ID_IMOVEL = A.LIG_ID_IMOVEL
		Left join contrato_adm_repasse D on D.LIG_ID_CONTRATO = C.ID_CONTRATO And D.LIG_ID_PROPRIETARIO = B.LIG_CODIGO_SOCIO
		Where A.LIG_ID_LOCACAO = :locacao And B.LIG_CODIGO_SOCIO = :proprietario ${exigirRepasse ? 'And D.LIG_ID_CONTRATO > 0' : ''}
		Order by C.ID_CONTRATO desc Limit 1`, { locacao: int(locacao), proprietario: int(proprietario) });
	return l || null;
}

/** Contrato vigente do proprietário no imóvel (Res Sperata, cancelados, repasse de extras, fat. loja): ativo primeiro, depois o maior. */
async function contratoVigente(c, proprietario, imovel) {
	const [l] = await consultar(c.t, `Select Coalesce(D.PERC_TAXA_ADM, 0) as PERC_TAXA_ADM, D.LIG_ID_PROPRIETARIO, D.LIG_ID_CONTRATO, a.LIG_ID_IMOVEL
		From contrato_adm_repasse D join contrato_adm a on a.ID_CONTRATO = D.LIG_ID_CONTRATO
		Where D.LIG_ID_PROPRIETARIO = :proprietario and a.LIG_ID_IMOVEL = :imovel
		Order by (a.ATIVO = 'True') desc, D.LIG_ID_CONTRATO desc Limit 1`, { proprietario: int(proprietario), imovel: int(imovel) });
	return { contrato: l ? int(l.LIG_ID_CONTRATO) : 0, perc: l ? num(l.PERC_TAXA_ADM) : 0 };
}

const avisoTaxaZero = (c, nome, decimo = false) => c.avisos.push(`Percentual da Taxa Administrativa${decimo ? ' do décimo' : ''} = ZERO. Proprietário: ${nome}. Não foi calculado o repasse.`);

// ------------------------------------------------------------------ títulos recebidos, 13º recebido e 13º de todos

/**
 * FaturarRecebidos / FaturarDecimoTerceiro (mesmas contas; o 13º não confere o pagamento do título nem busca o desconto) e
 * FaturarDecimoTodos (sem juros/multa/desconto; IR e base anteriores da ordem de locação).
 */
async function faturarTitulos(c, rotina) {
	const todos = rotina === 'decimo_todos';
	const sql = { recebidos: SQL_RECEBIDOS, decimos: SQL_DECIMOS, decimo_todos: SQL_DECIMO_TODOS }[rotina]();
	const linhas = await consultar(c.t, sql, { ordem: ordemId(c) });
	for (const r of linhas) {
		const titulo = int(r.LIG_CODIGO_CT_RECEB);
		const mvto = int(r.LIG_ID_MVTO_LOCA);
		const nomeProp = txt(r.N_RAZAO_SOCIAL_PROPRIETARIO);
		const nomeImovel = txt(r.N_NOME_IMOVEL);
		if (rotina === 'recebidos' && dataVazia(r.DATA_PGTO)) {
			c.avisos.push(`O documento: ${txt(r.DOCUMENTO)}, código: ${titulo} foi estornado/não foi baixado! Favor verificar!`);
			continue;
		}
		if (!todos && txt(r.SITUACAO_REPASSE) === 'F') continue;
		if (!primeiraVez(c, `lr:${titulo}:${mvto}`, `O título ${txt(r.DOCUMENTO)} (código ${titulo}, imóvel ${nomeImovel}, proprietário ${nomeProp})`)) continue;
		const decimo = txt(r.DECIMO);
		const aluguel = num(r.VALOR_ALUGUEL);
		let bruto = aluguel;
		let desconto = 0;
		if (!todos) {
			const quota = await prenota.fatorQuotaTitulo(c.t, titulo, mvto, 0);
			if (c.p.comJuros) bruto = soma(bruto, calc.roundTo2(calc.x87.mul(num(r.JUROS), quota)));
			if (c.p.comMulta) bruto = soma(bruto, calc.roundTo2(calc.x87.mul(num(r.VALOR_MULTA), quota)));
			if (rotina === 'recebidos' && decimo !== 'S') desconto = await descontoNaParcela(c, titulo);
		}

		// Contrato e percentual da taxa
		let contrato = 0;
		let garantido = ' ';
		let taxa = 0;
		let taxaDecimo = 0;
		let perc = 0;
		const ct = await contratoDaLocacao(c, r.LIG_ID_LOCACAO, r.LIG_ID_PROPRIETARIO, !todos);
		if (ct) {
			contrato = int(ct.ID_CONTRATO);
			garantido = txt(ct.ALUGUEL_GARANTIDO).charAt(0) || (todos ? 'N' : '');
			if (todos || decimo === 'S') {
				if (num(ct.TAXA_DECIMO_PERC) === 0 && !c.p.semTaxa) {
					avisoTaxaZero(c, nomeProp, true);
					continue;
				}
				perc = num(ct.TAXA_DECIMO_PERC);
				taxaDecimo = taxaDe(todos ? bruto : sub(bruto, desconto), perc);
			} else {
				if (num(ct.PERC_TAXA_ADM) === 0 && !c.p.semTaxa) {
					avisoTaxaZero(c, nomeProp);
					continue;
				}
				perc = num(ct.PERC_TAXA_ADM);
				taxa = taxaDe(sub(bruto, desconto), perc);
			}
		} else {
			// O desktop pede o percentual (InputBox); a web recusa o faturamento listando o que falta
			c.pendencias.push(`Imóvel ${nomeImovel}, proprietário ${nomeProp}: sem contrato de administração com repasse para o proprietário (o percentual da taxa${todos || decimo === 'S' ? ' do 13º' : ''} teria de ser digitado).`);
			continue;
		}

		let historico = (todos ? txt(c.o.DECIMO_TODOS) : txt(c.o.DECIMO_TERCEIRO)) === 'S' ? 'DOBRADO ' : '';
		historico += `${nomeImovel} REF: ${referencia(c)} PROP: ${nomeProp} ${txt(r.N_CNPJ_PROPRIETARIO)} LOC: ${txt(r.N_RAZAO_SOCIAL_CLIENTE)}/${txt(r.N_CPF_CLIENTE)} `;
		historico += `ALU: ${fmt(todos ? bruto : aluguel)} `;
		if (!todos && (c.p.comJuros || c.p.comMulta) && ((c.p.comJuros && num(r.JUROS) > 0) || (c.p.comMulta && num(r.VALOR_MULTA) > 0))) {
			historico += `C/JUROS e MULTA: ${fmt(bruto)} `;
		}
		if (desconto > 0) historico += `DESC: ${fmt(desconto)} `;
		let taxaLanc = 0;
		if (todos) {
			taxaLanc = taxaDecimo;
			if (taxaLanc > 0) historico += `TX: ${fmt(taxaLanc)} `;
		} else if (taxa > 0 || taxaDecimo > 0) {
			taxaLanc = decimo === 'S' ? taxaDecimo : taxa;
			historico += `TX: ${fmt(taxaLanc)} `;
		}

		// IR já calculado na ordem de locação
		let irAnt = 0;
		let baseAnt = 0;
		const anteriores = await consultar(c.t, `SELECT DISTINCT p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, a.LIG_ID_ORDEM, a.VALOR_ALUGUEL,
				a.VALOR_DESCONTO, a.TIPO_LANCAMENTO, a.VALOR, a.VALOR_ORIGINAL, a.BASE_ORIGINAL${todos ? ', a.BASE_CALCULO_IR' : ''}
			FROM locacao_ct_receb pp
			Inner JOIN ${FIN()}.ct_receb p ON p.CODIGO = pp.LIG_CODIGO_CT_RECEB
			Left JOIN mvto_locacoes a ON a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO
			WHERE pp.LIG_CODIGO_CT_RECEB = :titulo AND a.LIG_ID_PROPRIETARIO = pp.LIG_ID_PROPRIETARIO AND a.LIG_ID_ORDEM = pp.LIG_ID_ORDEM_LOCACAO
			AND a.DECIMO = pp.DECIMO AND a.LIG_ID_LOCACAO = :locacao AND pp.LIG_ID_MVTO_LOCA = :mvto
			ORDER BY p.FILIAL, a.LIG_ID_PROPRIETARIO, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, p.DATA_PGTO`, { titulo, locacao: int(r.LIG_ID_LOCACAO), mvto });
		for (const a of anteriores) {
			const tipo = txt(a.TIPO_LANCAMENTO);
			if (tipo === 'IR') irAnt = soma(irAnt, num(a.VALOR));
			else if (todos && tipo === 'P') baseAnt = soma(baseAnt, num(a.BASE_CALCULO_IR));
		}

		let repasse = todos ? sub(bruto, taxaLanc) : calc.paraDouble(calc.x87.sub(calc.x87.sub(bruto, desconto), taxaLanc));
		let baseIR = repasse;
		let ir = 0;
		if (irAnt !== 0) {
			ir = irAnt;
			if (todos) baseIR = baseAnt;
		} else if (txt(r.N_FIS_JUR_PROPRIETARIO) === 'F' && txt(r.N_FIS_JUR_LOCATARIO) === 'J' && baseIR > 0) {
			ir = await calcularIR(c, r.DATA_LANCAMENTO, baseIR);
		}
		const comum = {
			contrato, proprietario: r.LIG_ID_PROPRIETARIO, titulo, parcela: r.PARCELA, locacao: r.LIG_ID_LOCACAO, ordemLocacao: r.LIG_ID_ORDEM_LOCACAO,
			imovel: r.LIG_ID_IMOVEL, tipoImovel: r.TIPO_IMOVEL, garantido, decimo,
		};
		if (ir > 10) {
			repasse = sub(repasse, ir);
			historico += `BASE IR: ${fmt(baseIR)}  IR: ${fmt(ir)}`;
			await gravarMovimento(c, {
				...comum, servico: c.p.codIR, valor: ir, base: baseIR, aluguel: bruto, desconto: 0, debCre: 'D', observacao: historico + sufixo(c), tipo: 'IR',
			});
		}
		if (repasse !== 0 && txt(r.REPASSAR) === 'S') {
			const idRA = await gravarMovimento(c, {
				...comum, servico: c.p.codRepasse, valor: todos ? Math.abs(repasse) : repasse, base: baseIR, aluguel: bruto, desconto: todos ? 0 : desconto,
				debCre: repasse > 0 ? 'C' : 'D', observacao: historico + sufixo(c), tipo: 'RA',
			});
			await atualizarLigacao(c, titulo, mvto, idRA);
			if (todos ? taxaDecimo > 0 : (taxa > 0 || taxaDecimo > 0)) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codTaxaAdm, valor: taxaLanc, base: todos ? bruto : sub(bruto, desconto), aluguel: 0, desconto: 0, debCre: 'D',
					observacao: historico + sufixo(c), tipo: 'TA', taxaTipo: 'RA', controle: idRA, perc,
				});
			}
		}
		if (txt(r.REPASSAR) === 'N' && c.definitivo) {
			c.logs.push(['5', `INTEGRAÇÃO IMOBILIÁRIA/CONTABILIDADE - Ordem Repasse ${ordemId(c)} Imóvel: ${nomeImovel} CONFIGURADO P/NÃO GERAR REPASSE`]);
		}
	}
}

// ------------------------------------------------------------------ aluguel garantido

async function faturarGarantidos(c) {
	const o = c.o;
	const linhas = await consultar(c.t, SQL_GARANTIDOS(), { ordem: ordemId(c) });
	for (const r of linhas) {
		const titulo = int(r.LIG_CODIGO_CT_RECEB);
		const mvto = int(r.LIG_ID_MVTO_LOCA);
		const prop = int(r.LIG_ID_PROPRIETARIO);
		const locacao = int(r.LIG_ID_LOCACAO);
		const ordemLocacao = int(r.LIG_ID_ORDEM_LOCACAO);
		const nomeProp = txt(r.N_RAZAO_SOCIAL_PROPRIETARIO);
		const nomeImovel = txt(r.N_NOME_IMOVEL);
		if (!primeiraVez(c, `lr:${titulo}:${mvto}`, `O título ${txt(r.DOCUMENTO)} (código ${titulo}, imóvel ${nomeImovel}, proprietário ${nomeProp})`)) continue;
		const bruto = num(r.VALOR_ALUGUEL);
		const desconto = await descontoNaParcela(c, titulo);

		const ct = await contratoDaLocacao(c, locacao, prop, true);
		const contrato = ct ? int(ct.ID_CONTRATO) : 0;
		let perc = ct ? num(ct.PERC_TAXA_ADM) : 0;
		if (perc === 0 && !c.p.semTaxa) {
			// O desktop pergunta se continua o repasse com taxa zero; a web recusa o faturamento listando o caso
			c.pendencias.push(`Imóvel ${nomeImovel}, proprietário ${nomeProp}: percentual da taxa administrativa ZERO no contrato (aluguel garantido).`);
			continue;
		}
		let taxa = taxaDe(sub(bruto, desconto), perc);

		// Extras do contrato de administração
		let valorExtra = 0;
		const detalhesExtra = [];
		if (txt(o.CONSIDERAR_EXTRAS) === 'S') {
			for (const e of await consultar(c.t, SQL_EXTRAS_CONTRATO(), { ordem: ordemId(c), proprietario: prop, locacao })) {
				if (int(e.LIG_ID_MVTO_ADM) !== 0) continue;
				valorExtra = txt(e.DEB_CRE) === 'C' ? soma(valorExtra, num(e.VALOR_EXTRA)) : sub(valorExtra, num(e.VALOR_EXTRA));
				detalhesExtra.push(`${txt(e.N_NOME_SERVICO)} (${fmt(num(e.VALOR_EXTRA))})`);
			}
		}
		// Repasses diversos (extras, faturamento de loja e Res Sperata da ordem de locação do título)
		let repExtra = 0;
		let repFatur = 0;
		let repLuvas = 0;
		let taxaExtra = 0;
		const detalhesRepExtra = [];
		const prmDiversos = { ordem: ordemId(c), proprietario: prop, locacao, ordemLocacao };
		if (mesDe(o.DATA_PGTO_INICIAL) === mesDe(o.DATA_PGTO_FINAL)) {
			for (const d of await consultar(c.t, SQL_DIVERSOS(), prmDiversos)) {
				if (txt(d.REPASSAR) !== 'S') continue;
				const tipo = txt(d.TIPO_LANCAMENTO);
				const valor = num(d.VALOR);
				const credito = txt(d.DEB_CRE) === 'C';
				if (txt(o.REPASSAR_EXTRAS) === 'S') {
					if (tipo === 'E' || tipo === 'EX') {
						repExtra = credito ? soma(repExtra, valor) : sub(repExtra, valor);
						const [pt] = await consultar(c.t, `Select PERC_TAXA_ADM from mvto_locacoes where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :proprietario
							And LIG_ID_LOCACAO = :locacao And REPASSAR = 'S' And TIPO_LANCAMENTO = :tipo Limit 1`,
						{ ordem: ordemId(c), proprietario: int(d.LIG_ID_PROPRIETARIO), locacao: int(d.LIG_ID_LOCACAO), tipo });
						if (pt) taxaExtra = soma(taxaExtra, Math.abs(taxaDe(valor, num(pt.PERC_TAXA_ADM))));
					}
					detalhesRepExtra.push(`${txt(d.N_NOME_SERVICO)} (${fmt(valor)})`);
				}
				if (txt(o.REPASSAR_FATURLOJA) === 'S' && (tipo === 'F' || tipo === 'FT')) repFatur = credito ? soma(repFatur, valor) : sub(repFatur, valor);
				if (txt(o.REPASSAR_LUVAS) === 'S' && tipo === 'R') repLuvas = credito ? soma(repLuvas, valor) : sub(repLuvas, valor);
			}
		}
		const taxaFatur = Math.abs(taxaDe(repFatur, perc));

		let historico = `${nomeImovel} REF: ${referencia(c)} PROP: ${nomeProp} ${txt(r.N_CNPJ_PROPRIETARIO)} LOC: ${txt(r.N_RAZAO_SOCIAL_CLIENTE)}/${txt(r.N_CPF_CLIENTE)} `;
		historico += `ALU: ${fmt(bruto)} `;
		if (desconto > 0) historico += `DESC: ${fmt(desconto)} `;
		// fValAux do desktop é variável local nunca inicializada (o "* " sai ao acaso): aqui sempre o espaço
		historico += `TX: ${fmt(taxa)} `;
		if (valorExtra !== 0) historico += detalhesExtra.length ? ` EXTRA: ${detalhesExtra.join(', ')} ` : `EXTRA: ${fmt(Math.abs(valorExtra))} `;
		if (repExtra !== 0) {
			historico += detalhesRepExtra.length ? ` REPASSE EXTRA: ${detalhesRepExtra.join(', ')} ` : `REPASSE EXTRA: ${fmt(Math.abs(repExtra))} `;
			if (taxaExtra > 0) historico += `TX: ${fmt(taxaExtra)} `;
		}
		if (repFatur !== 0) {
			historico += `REPASSE FATUR.LOJA: ${fmt(Math.abs(repFatur))} `;
			if (taxaFatur > 0) historico += `TX: ${fmt(taxaFatur)} `;
		}
		if (repLuvas !== 0) historico += `REPASSE RES SPERATA: ${fmt(Math.abs(repLuvas))} `;

		let repasse = calc.paraDouble(calc.x87.soma(calc.x87.sub(calc.x87.sub(bruto, desconto), taxa), valorExtra));
		const baseIR = calc.paraDouble(calc.x87.sub(calc.x87.sub(bruto, desconto), taxa));
		let ir = 0;
		if (txt(r.N_FIS_JUR_PROPRIETARIO) === 'F' && txt(r.N_FIS_JUR_LOCATARIO) === 'J' && baseIR > 0) ir = await calcularIR(c, r.DATA_MVTO, baseIR);
		const comum = {
			contrato, proprietario: prop, titulo, parcela: r.PARCELA, locacao, ordemLocacao, imovel: r.LIG_ID_IMOVEL, tipoImovel: r.TIPO_IMOVEL,
			garantido: r.ALUGUEL_GARANTIDO, decimo: r.DECIMO,
		};
		if (ir > 10) {
			const [irLoc] = await consultar(c.t, `select m.VALOR from mvto_locacoes m where m.LIG_ID_ORDEM = :ordemLocacao and m.LIG_ID_LOCACAO = :locacao
				and m.LIG_ID_IMOVEL = :imovel and m.LIG_ID_PROPRIETARIO = :proprietario and m.TIPO_LANCAMENTO = 'IR' Limit 1`,
			{ ordemLocacao, locacao, imovel: int(r.LIG_ID_IMOVEL), proprietario: prop });
			if (irLoc && num(irLoc.VALOR) > 0) ir = num(irLoc.VALOR);
			repasse = sub(repasse, ir);
			historico += `BASE IR: ${fmt(baseIR)}  IR: ${fmt(ir)}`;
			await gravarMovimento(c, { ...comum, servico: c.p.codIR, valor: ir, base: baseIR, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c), tipo: 'IR' });
		}
		if (repasse !== 0 && txt(r.REPASSAR) === 'S') {
			const debCre = Number(calc.dec2s(repasse)) >= 0 ? 'C' : 'D';
			const idRA = await gravarMovimento(c, {
				...comum, servico: c.p.codRepasse, valor: Math.abs(repasse), base: baseIR, aluguel: bruto, desconto, debCre, observacao: historico + sufixo(c), tipo: 'RA',
			});
			await executar(c.t, 'update mvto_locacoes set LIG_ID_MVTO_ADM = :id, SITUACAO_REPASSE = :sit Where ID_CONTROLE = :mvto And LIG_ID_ORDEM_ADM = :ordem',
				{ id: idRA, sit: c.sit, mvto, ordem: ordemId(c) });
			await atualizarLigacao(c, titulo, mvto, idRA);
			// TA sempre (mesmo com taxa zero), como o desktop
			await gravarMovimento(c, {
				...comum, servico: c.p.codTaxaAdm, valor: taxa, base: baseIR, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico.trim() + sufixo(c),
				tipo: 'TA', taxaTipo: 'RA', controle: idRA, perc,
			});
		}
		// Extras do contrato (gravados mesmo sem o RA)
		if (valorExtra !== 0 && txt(o.CONSIDERAR_EXTRAS) === 'S') {
			for (const e of await consultar(c.t, SQL_EXTRAS_CONTRATO(), { ordem: ordemId(c), proprietario: prop, locacao })) {
				if (int(e.LIG_ID_MVTO_ADM) !== 0) continue;
				const id = await gravarMovimento(c, {
					...comum, servico: e.LIG_ID_SERVICO, valor: num(e.VALOR_EXTRA), base: 0, aluguel: 0, desconto: 0, debCre: txt(e.DEB_CRE),
					observacao: `${historico} (EXTRA)${sufixo(c)}`, tipo: 'EX', imovel: e.LIG_ID_IMOVEL, tipoImovel: e.TIPO_IMOVEL,
				});
				await executar(c.t, 'update contrato_adm_extras set LIG_ID_MVTO_ADM = :id, SITUACAO = :sit Where ID_CONTROLE = :controle', { id, sit: c.sit, controle: int(e.ID_CONTROLE) });
			}
		}
		// Repasses diversos: um lançamento REE/RFF/RRR por linha, com a taxa de cada um
		if (repExtra !== 0 || repFatur !== 0 || repLuvas !== 0) {
			for (const d of await consultar(c.t, SQL_DIVERSOS(), prmDiversos)) {
				const tipo = txt(d.TIPO_LANCAMENTO);
				if (txt(d.REPASSAR) !== 'S') continue;
				if (!((tipo === 'E' && txt(o.REPASSAR_EXTRAS) === 'S') || (tipo === 'F' && txt(o.REPASSAR_FATURLOJA) === 'S') || (tipo === 'R' && txt(o.REPASSAR_LUVAS) === 'S'))) continue;
				const chave = ['div', tipo, d.LIG_ID_ORDEM, d.LIG_ID_PROPRIETARIO, d.LIG_ID_LOCACAO, d.LIG_ID_SERVICO, d.EXERCICIO, d.COMPETENCIA, d.DEB_CRE, d.VALOR].join(':');
				const tipoRepasse = { E: 'REE', F: 'RFF', R: 'RRR' }[tipo];
				if (!primeiraVez(c, chave, `O repasse ${tipoRepasse} de ${fmt(num(d.VALOR))} (${txt(d.N_NOME_SERVICO).trim()}, ordem de aluguel ${int(d.LIG_ID_ORDEM)}, imóvel ${nomeImovel}, proprietário ${nomeProp})`)) continue;
				const valor = num(d.VALOR);
				let percDiv = 0;
				let taxaDiv = 0;
				if (tipoRepasse === 'RFF') {
					const [pt] = await consultar(c.t, 'Select PERC_TAXA_ADM from contrato_adm_repasse where LIG_ID_CONTRATO = :contrato And LIG_ID_PROPRIETARIO = :proprietario Limit 1',
						{ contrato, proprietario: prop });
					if (pt) {
						taxaDiv = taxaDe(valor, num(pt.PERC_TAXA_ADM));
						percDiv = num(pt.PERC_TAXA_ADM);
					}
				} else if (tipoRepasse === 'RRR') {
					taxaDiv = taxaDe(valor, 10);
					percDiv = 10;
				} else {
					const [pt] = await consultar(c.t, `Select PERC_TAXA_ADM from mvto_locacoes where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :proprietario
						And LIG_ID_LOCACAO = :locacao And REPASSAR = 'S' And ((TIPO_LANCAMENTO = 'E') OR (TIPO_LANCAMENTO = 'EX')) Limit 1`,
					{ ordem: ordemId(c), proprietario: int(d.LIG_ID_PROPRIETARIO), locacao: int(d.LIG_ID_LOCACAO) });
					if (pt) {
						taxaDiv = taxaDe(valor, num(pt.PERC_TAXA_ADM));
						percDiv = num(pt.PERC_TAXA_ADM);
					}
				}
				const baseDiv = sub(valor, taxaDiv);
				const idDiv = await gravarMovimento(c, {
					...comum, servico: d.LIG_ID_SERVICO, titulo: 0, locacao: d.LIG_ID_LOCACAO, ordemLocacao: d.LIG_ID_ORDEM, valor, base: baseDiv, aluguel: 0, desconto: 0,
					debCre: txt(d.DEB_CRE), observacao: `${calc.pad(d.COMPETENCIA, 2)}/${calc.pad(d.EXERCICIO, 4)}${sufixo(c)}`, tipo: tipoRepasse,
				});
				await executar(c.t, `update mvto_locacoes set LIG_ID_MVTO_ADM = :id, SITUACAO_REPASSE = :sit Where LIG_ID_ORDEM = :ordemLoc And LIG_ID_PROPRIETARIO = :proprietario
					And LIG_ID_LOCACAO = :locacao And LIG_ID_SERVICO = :servico And LIG_ID_ORDEM_ADM = :ordem`, {
					id: idDiv, sit: c.sit, ordemLoc: int(d.LIG_ID_ORDEM), proprietario: int(d.LIG_ID_PROPRIETARIO), locacao: int(d.LIG_ID_LOCACAO),
					servico: int(d.LIG_ID_SERVICO), ordem: ordemId(c),
				});
				if (taxaDiv > 0) {
					await gravarMovimento(c, {
						...comum, servico: c.p.codTaxaAdm, valor: taxaDiv, base: baseDiv, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c),
						tipo: 'TA', taxaTipo: tipoRepasse, controle: idDiv, perc: percDiv,
					});
				}
			}
		}
	}
}

// ------------------------------------------------------------------ extras do contrato de administração

async function faturarExtras(c) {
	const linhas = await consultar(c.t, `Select E.ID_CONTROLE, E.LIG_ID_CONTRATO, E.LIG_ID_SERVICO, E.LIG_ID_PROPRIETARIO, ${DATA('E.DATA_REFER')} AS DATA_REFER,
			E.VALOR_EXTRA, E.DEB_CRE, E.LIG_ID_MVTO_ADM, A.LIG_ID_IMOVEL, A.TIPO_IMOVEL, A.VALOR_ALUGUEL,
			If(A.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) AS N_NOME_IMOVEL, C.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, C.CNPJ
		From contrato_adm_extras E
		Join contrato_adm A on A.ID_CONTRATO = E.LIG_ID_CONTRATO
		Left Join boxes BO on BO.ID_BOX = A.LIG_ID_IMOVEL AND A.TIPO_IMOVEL = 'B'
		Left Join box_subbox SU on SU.ID_SUBBOX = A.LIG_ID_IMOVEL AND A.TIPO_IMOVEL = 'S'
		Left join ${PUB()}.cad_serv S on S.CODIGO = E.LIG_ID_SERVICO
		Left join ${PUB()}.cad_forn C on C.CODIGO = E.LIG_ID_PROPRIETARIO
		Where E.ID_CONTROLE <> 0 And E.LIG_ID_MVTO_ADM = 0 And E.LIG_ID_ORDEM_ADM = :ordem`, { ordem: ordemId(c) });
	for (const e of linhas) {
		if (!primeiraVez(c, `extra:${int(e.ID_CONTROLE)}`, `O extra ${int(e.ID_CONTROLE)}`)) continue;
		let historico = `${txt(e.N_NOME_IMOVEL)} REF: ${calc.mesAno(e.DATA_REFER)} PROP: ${txt(e.N_NOME_PROPRIETARIO)} ${txt(e.CNPJ)} `;
		const [loc] = await consultar(c.t, `select a.lig_id_locacao, a.valor_locacao from locacao_imoveis a Left join locacoes b on b.id_locacao = a.lig_id_locacao
			Where a.lig_id_imovel = :imovel and b.ativo = 'True' Limit 1`, { imovel: int(e.LIG_ID_IMOVEL) });
		historico += `ALU: ${fmt(num(e.VALOR_ALUGUEL))} `;
		const id = await gravarMovimento(c, {
			contrato: e.LIG_ID_CONTRATO, proprietario: e.LIG_ID_PROPRIETARIO, servico: e.LIG_ID_SERVICO, titulo: 0, parcela: 1,
			locacao: loc ? int(loc.lig_id_locacao) : 0, ordemLocacao: 0, valor: Math.abs(num(e.VALOR_EXTRA)), base: 0,
			aluguel: loc ? num(loc.valor_locacao) : 0, desconto: 0, debCre: txt(e.DEB_CRE), observacao: `${historico}${sufixo(c)} *Extras*`, tipo: 'EX',
			imovel: e.LIG_ID_IMOVEL, tipoImovel: e.TIPO_IMOVEL, garantido: 'N', decimo: 'N',
		});
		await executar(c.t, 'Update contrato_adm_extras Set SITUACAO = :sit, LIG_ID_ORDEM_ADM = :ordem, LIG_ID_MVTO_ADM = :id Where ID_CONTROLE = :controle',
			{ sit: c.sit, ordem: ordemId(c), id, controle: int(e.ID_CONTROLE) });
	}
}

// ------------------------------------------------------------------ repasse de extras da locação

async function repasseExtras(c) {
	const linhas = await consultar(c.t, SQL_REPASSE_EXTRA(), { ordem: ordemId(c) });
	for (const r of linhas) {
		if (dataVazia(r.DATA_PGTO)) {
			c.avisos.push(`O documento: ${txt(r.DOCUMENTO)}, código: ${int(r.LIG_CODIGO_CT_RECEB)} foi estornado/não foi baixado! Favor verificar!`);
			continue;
		}
		if (int(r.LIG_ID_MVTO_ADM) > 0 || int(r.LIG_ID_MVTO_REPASSE) > 0) continue;
		const mvto = int(r.CONTROLE_MVTO);
		const valor = num(r.VALOR);
		let perc = num(r.PERC_TAXA_ADM);
		let taxa = taxaDe(valor, perc);
		if (!(valor > 0)) continue;
		if (!primeiraVez(c, `ml:${mvto}`, `O extra ${txt(r.N_NOME_SERVICO).trim()} de ${fmt(valor)} (imóvel ${txt(r.N_NOME_IMOVEL)}, proprietário ${txt(r.N_NOME_PROPRIETARIO)})`)) continue;
		let historico = `${txt(r.N_NOME_IMOVEL)} REF: ${referencia(c)} PROP: ${txt(r.N_NOME_PROPRIETARIO)} ${txt(r.CNPJ_PROP)} LOC: ${txt(r.N_NOME_LOCATARIO)} ${txt(r.CNPJ_CLIE)} `;
		historico += `REPASSE EXTRA: ${txt(r.N_NOME_SERVICO).trim()}(${fmt(valor)}) `;
		const ct = await contratoVigente(c, r.LIG_ID_PROPRIETARIO, r.LIG_ID_IMOVEL);
		if (ct.perc === 0 && !c.p.semTaxa) {
			avisoTaxaZero(c, txt(r.N_NOME_PROPRIETARIO));
			continue;
		}
		perc = num(r.PERC_TAXA_ADM);
		taxa = taxaDe(valor, perc);
		const comum = {
			contrato: ct.contrato, proprietario: r.LIG_ID_PROPRIETARIO, titulo: r.LIG_CODIGO_CT_RECEB, parcela: 0, locacao: r.LIG_ID_LOCACAO,
			ordemLocacao: r.LIG_ID_ORDEM, imovel: r.LIG_ID_IMOVEL, tipoImovel: r.TIPO_IMOVEL, garantido: r.ALUGUEL_GARANTIDO, decimo: 'N',
		};
		const idRE = await gravarMovimento(c, {
			...comum, servico: r.LIG_ID_SERVICO, valor, base: valor, aluguel: num(r.VALOR_ALUGUEL), desconto: 0, debCre: 'C', observacao: historico + sufixo(c), tipo: 'RE',
		});
		await executar(c.t, 'Update mvto_locacoes Set SITUACAO_REPASSE = :sit, LIG_ID_MVTO_ADM = :id Where ID_CONTROLE = :mvto And LIG_ID_ORDEM_ADM = :ordem',
			{ sit: c.sit, id: idRE, mvto, ordem: ordemId(c) });
		await executar(c.t, 'Update locacao_extras Set SITUACAO_REPASSE = :sit Where LIG_ID_MVTO_LOCA = :mvto', { sit: c.sit, mvto });
		if (taxa > 0) {
			await gravarMovimento(c, {
				...comum, servico: c.p.codTaxaAdm, valor: taxa, base: 0, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c),
				tipo: 'TA', taxaTipo: 'RE', controle: idRE, perc,
			});
		}
	}
}

// ------------------------------------------------------------------ repasse do faturamento de loja

async function faturarRepasseFaturLoja(c) {
	const ordem = ordemId(c);
	const filtro = await consultar(c.t, 'Select LIG_ID_PROPRIETARIO From ordens_contrato_adm_filtro Where LIG_ID_ORDEM = :ordem', { ordem });
	const props = filtro.map((f) => int(f.LIG_ID_PROPRIETARIO));
	const filtroProp = (a) => (props.length ? `And ${a}LIG_ID_PROPRIETARIO IN (${props.join(',')})` : '');
	const irDescontados = new Set();
	const ordensLocacao = await consultar(c.t, `Select M.EXERCICIO, M.COMPETENCIA, M.LIG_ID_ORDEM, M.LIG_ID_MVTO_ADM From mvto_locacoes M
		Where M.TIPO_LANCAMENTO = 'FT' and M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem ${filtroProp('M.')}
		UNION DISTINCT
		Select M.EXERCICIO, M.COMPETENCIA, M.LIG_ID_ORDEM, M.LIG_ID_MVTO_ADM From mvto_locacoes M
		Where M.TIPO_LANCAMENTO = 'F' And M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem ${filtroProp('M.')}`, { ordem });
	for (const ol of ordensLocacao) {
		const ordemLoc = int(ol.LIG_ID_ORDEM);
		if (int(ol.LIG_ID_MVTO_ADM) > 0) continue;
		const linhas = await consultar(c.t, `Select DISTINCT M.ID_CONTROLE, M.TIPO_LANCAMENTO, M.OBSERVACAO, M.LIG_ID_ORDEM, M.DEB_CRE, M.LIG_ID_LOCACAO,
				M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, M.LIG_ID_MVTO_ADM, M.LIG_ID_SERVICO, M.VALOR, M.VALOR_ALUGUEL, M.BASE_CALCULO_IR, M.LIG_ID_PROPRIETARIO,
				A.LIG_ID_FILIAL, A.ALUGUEL_GARANTIDO, M.LIG_CODIGO_CT_RECEB, If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) AS N_NOME_IMOVEL,
				F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO
			From mvto_locacoes M
			Join contrato_adm A on A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL
			Join locacoes L on L.ID_LOCACAO = M.LIG_ID_LOCACAO
			Left Join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
			Left Join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
			Left join ${PUB()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
			Left join ${PUB()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
			Where M.REPASSAR = 'S' and M.TIPO_LANCAMENTO in ('F', 'FT', 'X', 'IR') And M.LIG_ID_ORDEM = :ordemLoc And M.LIG_ID_ORDEM_ADM = :ordem ${filtroProp('M.')}
			Order by M.LIG_ID_PROPRIETARIO`, { ordemLoc, ordem });
		for (const m of linhas) {
			if (int(m.LIG_ID_MVTO_ADM) !== 0) continue;
			const credito = txt(m.DEB_CRE) === 'C';
			if (!credito) continue; // linhas a débito (taxa, IR) não geram nada
			if (!primeiraVez(c, `ml:${int(m.ID_CONTROLE)}`, `O faturamento de loja de ${fmt(num(m.VALOR))} (ordem de aluguel ${ordemLoc}, imóvel ${txt(m.N_NOME_IMOVEL)}, proprietário ${txt(m.N_NOME_PROPRIETARIO)})`)) continue;
			const prop = int(m.LIG_ID_PROPRIETARIO);
			const tipo = txt(m.TIPO_LANCAMENTO);
			let titulo = 0;
			let historico = '';
			if (tipo === 'FT' || tipo === 'F') {
				historico = txt(m.OBSERVACAO);
				if (int(m.LIG_CODIGO_CT_RECEB) === 0) {
					const [g] = await consultar(c.t, `select c.LIG_CODIGO_CT_RECEB from locacao_ct_receb c left join mvto_locacoes m on m.ID_CONTROLE = c.LIG_ID_MVTO_LOCA
						join ${FIN()}.ct_receb r on r.CODIGO = c.LIG_CODIGO_CT_RECEB
						Where c.LIG_ID_ORDEM_LOCACAO = :ordemLoc and c.LIG_ID_PROPRIETARIO = :proprietario and m.LIG_ID_IMOVEL = :imovel
						and m.LIG_ID_LOCACAO = :locacao and m.TIPO_LANCAMENTO IN ('F', 'FT') Limit 1`,
					{ ordemLoc, proprietario: prop, imovel: int(m.LIG_ID_IMOVEL), locacao: int(m.LIG_ID_LOCACAO) });
					if (g) titulo = int(g.LIG_CODIGO_CT_RECEB);
				} else titulo = int(m.LIG_CODIGO_CT_RECEB);
			}
			const repasse = num(m.VALOR);
			const ct = await contratoVigente(c, prop, m.LIG_ID_IMOVEL);
			const comum = {
				contrato: ct.contrato, proprietario: prop, titulo, parcela: 0, locacao: m.LIG_ID_LOCACAO, ordemLocacao: m.LIG_ID_ORDEM, imovel: m.LIG_ID_IMOVEL,
				tipoImovel: m.TIPO_IMOVEL, garantido: m.ALUGUEL_GARANTIDO, decimo: 'N',
			};
			let idRF = 0;
			if (repasse > 0) {
				idRF = await gravarMovimento(c, {
					...comum, servico: m.LIG_ID_SERVICO, valor: repasse, base: repasse, aluguel: num(m.VALOR_ALUGUEL), desconto: 0, debCre: 'C',
					observacao: historico + sufixo(c), tipo: 'RF',
				});
				await executar(c.t, `update mvto_locacoes set LIG_ID_MVTO_ADM = :id, SITUACAO_REPASSE = :sit Where LIG_ID_ORDEM = :ordemLoc And LIG_ID_ORDEM_ADM = :ordem
					And LIG_ID_PROPRIETARIO = :proprietario And LIG_ID_LOCACAO = :locacao And LIG_ID_SERVICO = :servico`, {
					id: idRF, sit: c.sit, ordemLoc: int(m.LIG_ID_ORDEM), ordem, proprietario: prop, locacao: int(m.LIG_ID_LOCACAO), servico: int(m.LIG_ID_SERVICO),
				});
				for (const f of await consultar(c.t, `Select m.ID_CONTROLE, m.LIG_CODIGO_CT_RECEB from mvto_locacoes m where m.LIG_ID_ORDEM = :ordemLoc
					and m.LIG_ID_PROPRIETARIO = :proprietario and m.LIG_ID_LOCACAO = :locacao and m.TIPO_LANCAMENTO = 'F'`,
				{ ordemLoc: int(m.LIG_ID_ORDEM), proprietario: prop, locacao: int(m.LIG_ID_LOCACAO) })) {
					await atualizarLigacao(c, f.LIG_CODIGO_CT_RECEB, f.ID_CONTROLE, idRF);
				}
			}
			// Taxa: a já gerada na ordem de aluguel ou a do contrato
			let taxa = 0;
			let perc = 0;
			if (repasse > 0) {
				const [x] = await consultar(c.t, `Select VALOR, PERC_TAXA_ADM from mvto_locacoes Where LIG_ID_ORDEM = :ordemLoc And TIPO_LANCAMENTO = 'X'
					And LIG_ID_CONTROLE_TAXA = :controle ${filtroProp('')} Limit 1`, { ordemLoc, controle: int(m.ID_CONTROLE) });
				if (x) {
					taxa = num(x.VALOR);
					perc = num(x.PERC_TAXA_ADM);
				}
				if (taxa === 0) {
					const [pt] = await consultar(c.t, 'select a.PERC_TAXA_ADM from contrato_adm_repasse a where a.LIG_ID_CONTRATO = :contrato and a.LIG_ID_PROPRIETARIO = :proprietario Limit 1',
						{ contrato: ct.contrato, proprietario: prop });
					if (pt) {
						perc = num(pt.PERC_TAXA_ADM);
						taxa = taxaDe(repasse, perc);
					}
				}
			}
			if (taxa > 0) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codTaxaAdm, valor: taxa, base: 0, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c),
					tipo: 'TA', taxaTipo: 'RF', controle: idRF, perc,
				});
			}
			// IR da ordem de aluguel, uma vez por proprietário (o que já foi descontado no repasse do aluguel não entra)
			let ir = 0;
			let baseIR = 0;
			let aliq = 0;
			let idIR = 0;
			let totalFaturProp = 0;
			if (repasse > 0 && idRF > 0) {
				const [l] = await consultar(c.t, `Select A.ID_CONTROLE, A.BASE_CALCULO_IR, A.VALOR, A.ALIQ_IRRF from mvto_locacoes A WHERE A.ID_CONTROLE > 0
					AND A.SITUACAO_REPASSE <> 'F' AND A.TIPO_LANCAMENTO IN ('IR') AND A.LIG_ID_PROPRIETARIO = :proprietario AND A.LIG_ID_ORDEM = :ordemLoc Limit 1`,
				{ proprietario: prop, ordemLoc: int(m.LIG_ID_ORDEM) });
				if (l && !irDescontados.has(int(l.ID_CONTROLE))) {
					idIR = int(l.ID_CONTROLE);
					ir = num(l.VALOR);
					baseIR = num(l.BASE_CALCULO_IR);
					aliq = num(l.ALIQ_IRRF);
				}
				const [s] = await consultar(c.t, `Select Coalesce(Sum(VALOR), 0) AS TOTAL From mvto_locacoes Where TIPO_LANCAMENTO In ('F', 'FT') And DEB_CRE = 'C'
					And REPASSAR = 'S' And LIG_ID_ORDEM = :ordemLoc And LIG_ID_PROPRIETARIO = :proprietario And LIG_ID_ORDEM_ADM = :ordem`,
				{ ordemLoc: int(m.LIG_ID_ORDEM), proprietario: prop, ordem });
				totalFaturProp = num(s && s.TOTAL);
			}
			if (baseIR > totalFaturProp) {
				ir = 0;
				baseIR = 0;
			}
			if (ir > 0) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codIR, valor: ir, base: baseIR, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c),
					tipo: 'IR', taxaTipo: 'RF', controle: idRF, perc: aliq,
				});
				irDescontados.add(idIR);
			}
		}
		for (const f of await consultar(c.t, `Select ID_CONTROLE from mvto_locacoes Where (TIPO_LANCAMENTO = 'F' OR TIPO_LANCAMENTO = 'FT')
			And LIG_ID_ORDEM = :ordemLoc And LIG_ID_ORDEM_ADM = :ordem ${filtroProp('')}`, { ordemLoc, ordem })) {
			await executar(c.t, 'Update mvto_locacoes Set SITUACAO_REPASSE = :sit Where ID_CONTROLE = :id And LIG_ID_ORDEM_ADM = :ordem', { sit: c.sit, id: int(f.ID_CONTROLE), ordem });
			await executar(c.t, 'Update locacao_faturloja Set SITUACAO_REPASSE = :sit Where LIG_ID_MVTO_LOCA = :id', { sit: c.sit, id: int(f.ID_CONTROLE) });
		}
	}
}

// ------------------------------------------------------------------ Res Sperata (luvas) e parcelas canceladas

async function faturarRepasseLuvas(c) {
	for (const r of await consultar(c.t, SQL_LUVAS(), { ordem: ordemId(c) })) {
		if (int(r.LIG_ID_MVTO_ADM) > 0 || int(r.LIG_ID_MVTO_REPASSE) > 0) continue;
		if (txt(r.SITUACAO_REPASSE) === 'F') continue;
		const mvto = int(r.CONTROLE_MVTO);
		const titulo = int(r.LIG_CODIGO_CT_RECEB);
		if (!primeiraVez(c, `lr:${titulo}:${mvto}`, `O Res Sperata ${txt(r.DOCUMENTO)} (código ${titulo}, imóvel ${txt(r.N_NOME_IMOVEL)}, proprietário ${txt(r.N_NOME_PROPRIETARIO)})`)) continue;
		const valor = num(r.VALOR);
		let historico = `${txt(r.N_NOME_IMOVEL)} REF: ${referencia(c)} PROP: ${txt(r.N_NOME_PROPRIETARIO)} ${txt(r.CNPJ_PROP)} LOC: ${txt(r.N_NOME_LOCATARIO)}/${txt(r.CNPJ_CLIE)} `;
		historico += `RES SPERATA: ${fmt(valor)} `;
		const ct = await contratoVigente(c, r.LIG_ID_PROPRIETARIO, r.LIG_ID_IMOVEL);
		if (ct.perc === 0 && !c.p.semTaxa) {
			avisoTaxaZero(c, txt(r.N_NOME_PROPRIETARIO));
			continue;
		}
		const taxa = taxaDe(valor, ct.perc);
		if (taxa > 0) historico += `TAXA: ${fmt(taxa)} `;
		if (valor > 0) {
			const comum = {
				contrato: ct.contrato, proprietario: r.LIG_ID_PROPRIETARIO, titulo, locacao: r.LIG_ID_LOCACAO, ordemLocacao: r.LIG_ID_ORDEM,
				imovel: r.LIG_ID_IMOVEL, tipoImovel: r.TIPO_IMOVEL, garantido: r.ALUGUEL_GARANTIDO, decimo: 'N',
			};
			const idRR = await gravarMovimento(c, {
				...comum, servico: c.p.codResSperata, parcela: r.PARCELA, valor: sub(valor, taxa), base: valor, aluguel: valor, desconto: 0, debCre: 'C',
				observacao: historico + sufixo(c), tipo: 'RR',
			});
			await atualizarLigacao(c, titulo, mvto, idRR);
			if (taxa > 0) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codTaxaAdm, parcela: 0, valor: taxa, base: 0, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c),
					tipo: 'TA', taxaTipo: 'RR', controle: idRR, perc: ct.perc,
				});
			}
		}
	}
}

async function faturarRepasseCancelados(c) {
	for (const r of await consultar(c.t, SQL_CANCELADOS(), { ordem: ordemId(c) })) {
		if (int(r.LIG_ID_MVTO_ADM) > 0 || int(r.LIG_ID_MVTO_REPASSE) > 0) continue;
		const mvto = int(r.CONTROLE_MVTO);
		const titulo = int(r.LIG_CODIGO_CT_RECEB);
		const aluguel = num(r.VALOR_ALUGUEL);
		let bruto = aluguel;
		const quota = await prenota.fatorQuotaTitulo(c.t, titulo, mvto, 0);
		if (c.p.comJuros) bruto = soma(bruto, calc.roundTo2(calc.x87.mul(num(r.JUROS), quota)));
		if (c.p.comMulta) bruto = soma(bruto, calc.roundTo2(calc.x87.mul(num(r.VALOR_MULTA), quota)));
		if (txt(r.SITUACAO_REPASSE) === 'F') continue;
		if (!primeiraVez(c, `lr:${titulo}:${mvto}`, `A parcela cancelada ${txt(r.DOCUMENTO)} (código ${titulo}, imóvel ${txt(r.N_NOME_IMOVEL)}, proprietário ${txt(r.N_NOME_PROPRIETARIO)})`)) continue;
		const ct = await contratoVigente(c, r.LIG_ID_PROPRIETARIO, r.LIG_ID_IMOVEL);
		if (ct.perc === 0 && !c.p.semTaxa) {
			// O desktop mostra o nome de outro dataset (Res Sperata) nesta mensagem; aqui o proprietário da parcela
			avisoTaxaZero(c, txt(r.N_NOME_PROPRIETARIO));
			continue;
		}
		const taxa = taxaDe(bruto, ct.perc);
		const repasse = sub(bruto, taxa);
		let historico = `${txt(r.N_NOME_IMOVEL)} REF: ${referencia(c)} PROP: ${txt(r.N_NOME_PROPRIETARIO)} ${txt(r.CNPJ_PROP)} LOC: ${txt(r.N_NOME_LOCATARIO)}/${txt(r.CNPJ_CLIE)} `;
		historico += `ALU: ${fmt(aluguel)} `;
		if ((c.p.comJuros && num(r.JUROS) > 0) || (c.p.comMulta && num(r.VALOR_MULTA) > 0)) historico += `C/JUROS e MULTA: ${fmt(bruto)} `;
		historico += `REPASSE: ${fmt(repasse)} `;
		if (taxa > 0) historico += `TAXA: ${fmt(taxa)} `;
		historico += '*Cancelamento*';
		if (repasse > 0) {
			const comum = {
				contrato: ct.contrato, proprietario: r.LIG_ID_PROPRIETARIO, titulo, locacao: r.LIG_ID_LOCACAO, ordemLocacao: r.LIG_ID_ORDEM,
				imovel: r.LIG_ID_IMOVEL, tipoImovel: r.TIPO_IMOVEL, garantido: r.ALUGUEL_GARANTIDO, decimo: 'N',
			};
			const idRA = await gravarMovimento(c, {
				...comum, servico: c.p.codRepasse, parcela: r.PARCELA, valor: repasse, base: num(r.VALOR), aluguel: bruto, desconto: 0, debCre: 'C',
				observacao: historico + sufixo(c), tipo: 'RA',
			});
			await atualizarLigacao(c, titulo, mvto, idRA);
			if (taxa > 0) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codTaxaAdm, parcela: 0, valor: taxa, base: 0, aluguel: 0, desconto: 0, debCre: 'D', observacao: historico + sufixo(c),
					tipo: 'TA', taxaTipo: 'RA', controle: idRA, perc: ct.perc,
				});
			}
		}
	}
}

// ------------------------------------------------------------------ títulos (definitivo)

const empresaEquifax = (c) => guardado(c, 'equifax', async () => {
	const [l] = await consultar(c.t, 'select TIPO_EQUIFAX from empresas where filial = :filial', { filial: int(c.o.LIG_ID_FILIAL) });
	return l && ['0', '1', '2'].includes(String(l.TIPO_EQUIFAX)) ? String(l.TIPO_EQUIFAX) : '0';
});
const competenciaTitulo = (c) => `${calc.pad(c.mes, 2)}/${calc.pad(c.ano, 4)}`;

/** GravarContasAPagar (sql_Pagar do data module). */
async function gravarContasPagar(c, { proprietario, documento, historico, valor }) {
	// baixas-somente-leitura: título novo nasce em aberto (VALOR_PAGO 0, DATA_PGTO zerada), como GravarContasAPagar do desktop
	const codigo = await inserir(c.t, `Insert Into ${FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
			VALOR_PAGO, DATA_PGTO, PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO,
			COMPETENCIA, IMPRESSO, AGRUP_ORIGEM, INADIMPLENCIA, COMPRADOR, AGRUP_DESTINO, ID_INTERNA)
		Values (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :plano, 0, :centro, 0, '0000-00-00', 'N', 0, 0, :hoje, 0, 0, 0, 1, ' ',
			:tipo, :competencia, 'N', 0, 0, :usuario, 0, 0)`, {
		filial: int(c.o.LIG_ID_FILIAL), documento, fornecedor: int(proprietario), valor: calc.dec2s(valor), vencimento: dataGravar(c.o.DATA_VENCIMENTO),
		historico: Buffer.from(String(historico ?? ''), 'latin1'), plano: int(c.o.LIG_ID_PLANO_FINANCEIRO), centro: int(c.o.LIG_ID_CENTROCUSTO), hoje: c.hoje,
		tipo: int(c.o.LIG_ID_TIPO_RECEBIMENTO), competencia: competenciaTitulo(c), usuario: c.usuario,
	});
	c.titulos.push({ tipo: 'pagar', codigo, documento, valor: calc.dec2(valor), proprietario: int(proprietario) });
	c.logs.push(['1', `IMOBILIARIA > CT_PAGAR: INCLUSAO DO PAGAMENTO CÓD= ${codigo}, DOCUMENTO ${documento} PARCELA = 1 CADASTRADO NA ORDEM REPASSE= ${ordemId(c)}`]);
	return codigo;
}

/** GravarContasAReceber (sql_Receber do data module). */
async function gravarContasReceber(c, { cliente, proprietario, documento, historico, valor }) {
	// baixas-somente-leitura: título novo nasce em aberto (VALOR_PAGO 0, DATA_PGTO zerada e COD_CAIXA 0), como GravarContasAReceber do desktop
	const codigo = await inserir(c.t, `Insert Into ${FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, VALOR, ACRESCIMO, VENCIMENTO, TIPO_EQUIFAX, HISTORICO,
			CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO, TIPO_RECEBIMENTO, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS,
			CHAVE_MVTO, PARCELA, NUM_BLOQUETO, DATA_DESCONTO, CONTA_DESCONTO, SITUACAO, INADIMPLENCIA, CARTORIO, CAUCAO, COMPETENCIA, AGRUP_ORIGEM,
			OBS_PERDIDO, COD_CAIXA, AGRUP_DESTINO)
		values (:filial, :documento, :cliente, :valor, 0, :vencimento, :equifax, :historico, :plano, 0, 0, 0, '0000-00-00', :tipo, 'N', 'N', 'N', :usuario,
			:hoje, 0, 0, 0, 1, '', '0000-00-00', 0, '', '0000-00-00', '0000-00-00', '0000-00-00', :competencia, 0, '', 0, 0)`, {
		filial: int(c.o.LIG_ID_FILIAL), documento, cliente: int(cliente), valor: calc.dec2s(valor), vencimento: dataGravar(c.o.DATA_VENCIMENTO),
		equifax: await empresaEquifax(c), historico: Buffer.from(String(historico ?? ''), 'latin1'), plano: int(c.o.LIG_ID_PLANO_FINANCEIRO),
		tipo: int(c.o.LIG_ID_TIPO_RECEBIMENTO), usuario: c.usuario, hoje: c.hoje, competencia: competenciaTitulo(c),
	});
	c.titulos.push({ tipo: 'receber', codigo, documento, valor: calc.dec2(valor), proprietario: int(proprietario) });
	c.logs.push(['1', `IMOBILIARIA - INCLUSAO NO CT_RECEB, DOCUMENTO ${documento}, CODIGO: ${codigo} PARCELA = 1 CADASTRADO NA ORDEM REPASSE = ${ordemId(c)}`]);
	return codigo;
}

const ligarPagar = (c, { pagar = 0, receb = 0, prenota: idPrenota = 0, mvto = 0 }) => executar(c.t,
	`Insert into contrato_adm_ct_pagar (LIG_CODIGO_CT_PAGAR, LIG_CODIGO_CT_RECEB_GERADOR, LIG_ID_ORDEM_ADM, LIG_ID_PRENOTA, LIG_ID_MVTO_ADM)
	Values (:pagar, :receb, :ordem, :prenota, :mvto)`, { pagar: int(pagar), receb: int(receb), ordem: ordemId(c), prenota: int(idPrenota), mvto: int(mvto) });

const documentoRep = (c, prop) => `REP${calc.pad(prop, 4)}/${calc.pad(ordemId(c), 2)}${txt(c.o.DECIMO_TERCEIRO) === 'S' || txt(c.o.DECIMO_TODOS) === 'S' ? '*' : ''}`;

/** GerarFinanceiroContasPagarAluguel: título a pagar de cada pré-nota (ramo A) ou, sem taxa, da soma dos repasses (ramo B). Devolve o último código. */
async function gerarContasPagarAluguel(c) {
	const linhas = await consultar(c.t, `Select distinct m.LIG_ID_ORDEM_ADM, m.LIG_ID_PROPRIETARIO, p.ID, p.TOTAL_ALUGUEL, p.TOTAL_REPASSE, p.HISTORICO
		from mvto_contrato_adm m left outer join prenota_servico p on p.LIG_ID_ORDEM_ADM = m.LIG_ID_ORDEM_ADM and p.LIG_ID_PROPRIETARIO = m.LIG_ID_PROPRIETARIO
		where m.LIG_ID_ORDEM_ADM = :ordem`, { ordem: ordemId(c) });
	let codigo = 0;
	for (const n of linhas) {
		const prop = int(n.LIG_ID_PROPRIETARIO);
		const totalRepasse = num(n.TOTAL_REPASSE);
		if ((n.TOTAL_ALUGUEL !== null && num(n.TOTAL_ALUGUEL) > 0) || totalRepasse > 0) {
			// O desktop recalcula pela fórmula, mas fica sempre com o TOTAL_REPASSE da pré-nota
			if (totalRepasse > 0) {
				codigo = await gravarContasPagar(c, { proprietario: prop, documento: documentoRep(c, prop), historico: txt(n.HISTORICO), valor: totalRepasse });
				if (codigo > 0) await ligarPagar(c, { pagar: codigo, prenota: n.ID });
			}
		} else if (c.p.semTaxa) {
			const movs = await consultar(c.t, `Select ID_CONTROLE, LIG_ID_PROPRIETARIO, OBSERVACAO, VALOR, DEB_CRE, VALOR_ALUGUEL, LIG_CODIGO_CT_RECEB_GERADOR, TIPO_LANCAMENTO
				from mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem and LIG_ID_PROPRIETARIO = :proprietario and TIPO_LANCAMENTO IN ('RA', 'RF', 'RE', 'RR')
				Order by ID_CONTROLE`, { ordem: ordemId(c), proprietario: prop });
			codigo = 0;
			if (!movs.length) continue;
			let historico = `TX ${txt(movs[0].OBSERVACAO)}`;
			if (movs.length > 1) historico += ` (+${movs.length - 1} lançamento(s) do proprietário nesta ordem)`;
			let valor = 0;
			for (const m of movs) {
				if (num(m.VALOR) !== 0) valor = txt(m.DEB_CRE) === 'D' ? sub(valor, Math.abs(num(m.VALOR))) : soma(valor, Math.abs(num(m.VALOR)));
				else if (txt(m.DEB_CRE) !== 'D') valor = soma(valor, num(m.VALOR_ALUGUEL));
			}
			valor = calc.roundTo2(valor);
			if (valor > 0) {
				codigo = await gravarContasPagar(c, { proprietario: prop, documento: documentoRep(c, prop), historico, valor });
				if (codigo > 0) {
					c.pagosSemTaxa.add(prop);
					for (const m of movs) await ligarPagar(c, { pagar: codigo, receb: m.LIG_CODIGO_CT_RECEB_GERADOR, mvto: m.ID_CONTROLE });
				}
			}
		}
	}
	return codigo;
}

/** GerarContasPagarExtras: saldo dos lançamentos sem pré-nota (RF, RE, RR, EX) por proprietário: a pagar se credor, a receber se devedor. */
async function gerarContasPagarExtras(c) {
	const grupos = await consultar(c.t, `Select MIN(M.ID_CONTROLE) AS ID_CONTROLE, M.TIPO_LANCAMENTO, M.LIG_ID_PROPRIETARIO, M.DEB_CRE, SUM(M.VALOR) As VALOR,
			MIN(M.OBSERVACAO) AS OBSERVACAO, MIN(M.LIG_CODIGO_CT_RECEB_GERADOR) AS LIG_CODIGO_CT_RECEB_GERADOR,
			MIN(If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO)) AS N_NOME_IMOVEL
		from mvto_contrato_adm M
		Inner join ordens_contrato_adm A on A.ID_ORDEM = M.LIG_ID_ORDEM_ADM
		Left Join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
		Left Join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
		Where M.TIPO_LANCAMENTO IN ('RF', 'RE', 'RR', 'EX') And M.LIG_ID_ORDEM_ADM = :ordem And M.LIG_ID_PRENOTA = 0
		Group by M.LIG_ID_PROPRIETARIO, M.TIPO_LANCAMENTO, M.DEB_CRE
		Order by M.LIG_ID_PROPRIETARIO, M.TIPO_LANCAMENTO, M.DEB_CRE`, { ordem: ordemId(c) });
	// Quebra por proprietário: do primeiro grupo vêm imóvel, título gerador, movimento e histórico
	const porProp = [];
	const repetidos = new Set();
	for (const g of grupos) {
		// RF/RE/RR do proprietário que já recebeu o título do repasse sem taxa (ramo B) não entram de novo (o desktop pagava duas vezes)
		if (c.pagosSemTaxa.has(int(g.LIG_ID_PROPRIETARIO)) && txt(g.TIPO_LANCAMENTO) !== 'EX') {
			repetidos.add(int(g.LIG_ID_PROPRIETARIO));
			continue;
		}
		const ultimo = porProp[porProp.length - 1];
		if (!ultimo || ultimo.prop !== int(g.LIG_ID_PROPRIETARIO)) {
			porProp.push({ prop: int(g.LIG_ID_PROPRIETARIO), imovel: txt(g.N_NOME_IMOVEL), receb: int(g.LIG_CODIGO_CT_RECEB_GERADOR), mvto: int(g.ID_CONTROLE),
				historico: txt(g.OBSERVACAO), debito: 0, credito: 0 });
		}
		const p = porProp[porProp.length - 1];
		if (txt(g.DEB_CRE) === 'D') p.debito = soma(p.debito, num(g.VALOR));
		else p.credito = soma(p.credito, num(g.VALOR));
	}
	for (const prop of repetidos) {
		c.avisos.push(`Os repasses de fat. loja, extras e Res Sperata do proprietário ${prop} já entraram no título do repasse sem taxa e não foram pagos de novo no título de extras.`);
	}
	for (const p of porProp) {
		let historico = p.historico;
		const extras = await consultar(c.t, `Select E.VALOR_EXTRA, E.OBSERVACAO from mvto_contrato_adm M Left join contrato_adm_extras E on E.LIG_ID_MVTO_ADM = M.ID_CONTROLE
			Where M.TIPO_LANCAMENTO = 'EX' and M.LIG_ID_ORDEM_ADM = :ordem and M.LIG_ID_PROPRIETARIO = :proprietario Order by E.DATA_REFER`,
		{ ordem: ordemId(c), proprietario: p.prop });
		extras.forEach((e, i) => { historico += `${i === 0 ? ', Extra: ' : ', '}${fmt(num(e.VALOR_EXTRA))} (${txt(e.OBSERVACAO)})`; });
		const imovelDoc = calc.acentos(p.imovel.split(' ').join('')).trim();
		// Currency no desktop: 4 casas
		const credito = Number(p.credito.toFixed(4));
		const debito = Number(p.debito.toFixed(4));
		if (credito > debito) {
			const valor = sub(credito, debito);
			if (valor > 0) {
				const codigo = await gravarContasPagar(c, { proprietario: p.prop, documento: `Rep${imovelDoc}/${calc.pad(p.prop, 3)}/${calc.pad(ordemId(c), 2)}`, historico, valor });
				if (codigo > 0) await ligarPagar(c, { pagar: codigo, receb: p.receb, mvto: p.mvto });
			}
		} else {
			const valor = sub(debito, credito);
			const cli = await prenota.clienteDoProprietario(c.t, p.prop);
			if (!cli && valor > 0) {
				const mensagem = `Não foi encontrado o cadastro de cliente do proprietário de código ${p.prop}. O título a receber do saldo negativo não pode ser gerado. Favor cadastrá-lo!`;
				throw new ErroOrdem('invalido', mensagem, { erros: [mensagem] });
			}
			if (valor > 0) {
				const codigo = await gravarContasReceber(c, {
					cliente: cli.cliente, proprietario: p.prop, documento: `${imovelDoc}/${calc.pad(p.prop, 3)}/${calc.pad(ordemId(c), 2)}r`, historico, valor,
				});
				if (codigo > 0) await ligarPagar(c, { receb: codigo, mvto: p.mvto });
			}
		}
	}
}

// ------------------------------------------------------------------ total, dados da nota e faturar

/**
 * qrySoma do desktop: total da ordem = aluguel bruto dos RA − taxas, extras e IR a débito − repasses de extra a débito + bases dos
 * repasses de fat. loja + Res Sperata e repasses a crédito + retenções das pré-notas que retêm PIS/COFINS. Soma prévia e definitivo.
 */
async function calcularTotal(t, id) {
	const [s] = await consultar(t, `Select
		(Select Coalesce(Sum(a.VALOR_ALUGUEL - a.VALOR_DESCONTO), 0) From mvto_contrato_adm a Where a.LIG_ID_ORDEM_ADM = :ordem And a.TIPO_LANCAMENTO = 'RA')
		- (Select Coalesce(Sum(a.VALOR), 0) From mvto_contrato_adm a Where a.LIG_ID_ORDEM_ADM = :ordem And a.TIPO_LANCAMENTO IN ('TA', 'EX', 'IR') And a.DEB_CRE = 'D')
		- (Select Coalesce(Sum(a.VALOR), 0) From mvto_contrato_adm a Where a.LIG_ID_ORDEM_ADM = :ordem And a.TIPO_LANCAMENTO IN ('RE', 'REE') And a.DEB_CRE = 'D')
		+ (Select Coalesce(Sum(a.BASE_CALCULO_IR), 0) From mvto_contrato_adm a Where a.LIG_ID_ORDEM_ADM = :ordem And a.TIPO_LANCAMENTO IN ('RF', 'RFF') And a.DEB_CRE = 'C')
		+ (Select Coalesce(Sum(a.VALOR), 0) From mvto_contrato_adm a Where a.LIG_ID_ORDEM_ADM = :ordem And a.TIPO_LANCAMENTO IN ('RR', 'RRR', 'RE', 'REE') And a.DEB_CRE = 'C')
		+ (Select Coalesce(Sum(b.VALOR_IRRF + b.VALOR_PIS + b.VALOR_COFINS + b.VALOR_CSLL), 0) From prenota_servico b Where b.LIG_ID_ORDEM_ADM = :ordem And b.RETER_PIS_COFINS = 'S')
		AS total_ordem`, { ordem: int(id) });
	return calc.dec2(num(s && s.total_ordem));
}

const campo = (dados, ...nomes) => {
	for (const n of nomes) if (dados[n] !== undefined && dados[n] !== null && dados[n] !== '') return dados[n];
	return undefined;
};

/**
 * Dados da nota (tela "Dados adicionais para o faturamento da Taxa Administrativa" do desktop): empresa (padrão: a da primeira
 * pré-nota da ordem ou a da ordem), transação de venda de saída ativa da empresa (obrigatória), série da transação (padrão: a
 * primeira) e plano financeiro (padrão: o da transação ou o da ordem). Problemas voltam em `erros` (422).
 */
async function dadosDaNota(t, ordem, dados, avisos) {
	const [pn] = await consultar(t, 'Select LIG_ID_FILIAL From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem Limit 1', { ordem: int(ordem.ID_ORDEM) });
	const filialPadrao = pn ? int(pn.LIG_ID_FILIAL) : 0;
	const nf = { filial: filialPadrao, transacao: 0, serie: 0, plano: 0, numero: 0 };
	if (!TIPOS_NOTA.some((k) => txt(ordem[k]) === 'S')) return nf;
	const erros = [];
	nf.filial = int(campo(dados, 'filial_nf', 'empresa_nf', 'nf_filial')) || filialPadrao || int(ordem.LIG_ID_FILIAL);
	nf.transacao = int(campo(dados, 'transacao', 'transacao_nf', 'nf_transacao'));
	let serie = int(campo(dados, 'serie', 'serie_nf', 'nf_serie'));
	let plano = int(campo(dados, 'plano_financeiro', 'plano_financeiro_nf', 'nf_plano_financeiro'));
	nf.numero = int(campo(dados, 'numero_nf', 'nf_numero'));
	const [emp] = await consultar(t, 'Select FILIAL From empresas Where FILIAL = :filial', { filial: nf.filial });
	if (!emp) erros.push(`A empresa ${nf.filial} da nota não existe.`);
	if (nf.transacao <= 0) erros.push('É necessário informar a Transação para poder prosseguir.');
	let tr = null;
	if (nf.transacao > 0) {
		[tr] = await consultar(t, `Select CODIGO, CENTRO_CUSTO, SERIE1, SERIE2, SERIE3, SERIE4, SERIE5 From transacoes
			Where CODIGO = :transacao And FILIAL = :filial And ENT_SAI = 'S' And TIPO = 'V' And ATIVA <> 'N'`, { transacao: nf.transacao, filial: nf.filial });
		if (!tr) erros.push(`A transação ${nf.transacao} não é uma transação de venda (saída) ativa da empresa ${nf.filial}.`);
	}
	if (tr) {
		const series = [];
		for (const k of ['SERIE1', 'SERIE2', 'SERIE3', 'SERIE4', 'SERIE5']) {
			if (int(tr[k]) <= 0) continue;
			const [s] = await consultar(t, `Select CODIGO From series Where FILIAL = :filial And (TIPO_IMPR In ('N', 'PE', 'CF', 'DN', 'DS', 'DC', 'DT') Or TIPO_IMPR Is Null)
				And CODIGO = :codigo`, { filial: nf.filial, codigo: int(tr[k]) });
			if (s) series.push(int(s.CODIGO));
		}
		if (!serie) serie = series[0] || 0;
		if (serie <= 0) erros.push('É necessário informar a Série para poder prosseguir.');
		else if (!series.includes(serie)) erros.push(`A série ${serie} não é uma das séries da transação ${nf.transacao}.`);
		if (!plano) plano = int(tr.CENTRO_CUSTO) > 0 ? int(tr.CENTRO_CUSTO) : int(ordem.LIG_ID_PLANO_FINANCEIRO);
	}
	if (tr && plano <= 0) erros.push('É necessário informar o plano financeiro para poder prosseguir.');
	if (erros.length) throw new ErroOrdem('invalido', erros.join(' '), { erros });
	nf.serie = serie;
	nf.plano = plano;
	const [ult] = await consultar(t, `Select N.CODIGO, S.NUM_AUTO, S.ULT_NF From series As S Left Outer Join cad_nf As N On (N.SERIE = S.CODIGO And N.NUMERO_NF = S.ULT_NF)
		Where S.CODIGO = :serie Limit 1`, { serie });
	if (ult && txt(ult.NUM_AUTO) === '0' && int(ult.ULT_NF) > 0 && int(ult.CODIGO) <= 0) avisos.push('O último faturamento informado na série da nota não está na base de dados.');
	return nf;
}

async function resumoMovimento(t, ordem) {
	const [m] = await consultar(t, `Select COUNT(*) AS qtd, IFNULL(SUM(IF(TIPO_LANCAMENTO = 'IR', VALOR, 0)), 0) AS ir,
		IFNULL(SUM(IF(TIPO_LANCAMENTO = 'TA', VALOR, 0)), 0) AS taxa From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem`, { ordem });
	const [p] = await consultar(t, 'Select COUNT(*) AS qtd From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem', { ordem });
	const [o] = await consultar(t, `Select COALESCE(SITUACAO, 'A') AS SITUACAO, COALESCE(TOTAL_VALOR, 0) AS TOTAL_VALOR, ${DATA('DATA_FATURAMENTO')} AS DATA_FATURAMENTO
		From ordens_contrato_adm Where ID_ORDEM = :ordem`, { ordem });
	return {
		situacao: txt(o && o.SITUACAO) || 'A', total: calc.dec2(num(o && o.TOTAL_VALOR)), data_faturamento: (o && o.DATA_FATURAMENTO) || null,
		lancamentos: int(m.qtd), ir: calc.dec2(num(m.ir)), taxa: calc.dec2(num(m.taxa)), prenotas: int(p.qtd),
	};
}

/**
 * Fatura a ordem de repasse (prévia ou definitivo), como o botão Prévia/Faturar do desktop.
 *   opcoes: { definitivo, confirmar (faturar mesmo com outra ordem já faturada hoje), filtroFilial (trecho de filiais.condicao sobre "O"),
 *             transaction (usa a de quem chama, sem commit), conferencia (só scripts de conferência: refaz ordem já faturada),
 *             dados da nota: filial_nf, transacao, serie, plano_financeiro, numero_nf }
 * Devolve { codigo, situacao, message, antes, depois, movimento: { qtd, total, ir, taxa }, prenotas: { qtd }, titulos: { pagar, receber, valor },
 *           avisos, logs } — `logs` são as linhas da tabela log do desktop ([ação, histórico]) para quem chama gravar depois do commit.
 */
async function faturar(req, id, opcoes = {}) {
	const definitivo = opcoes.definitivo === true || ['true', 'S', '1'].includes(String(opcoes.definitivo));
	const confirmar = opcoes.confirmar === true || ['true', 'S', '1'].includes(String(opcoes.confirmar));
	const conferencia = opcoes.conferencia === true;
	const codigo = conferencia ? int(id) : ordens.codigoReal(id);
	const usuario = int(req && req.userId);
	const filtroFilial = opcoes.filtroFilial || '';

	const executarFaturamento = async (t) => {
		const [ordem] = await consultar(t, `Select O.ID_ORDEM, O.LIG_ID_FILIAL, IFNULL(O.SITUACAO, 'A') AS SITUACAO, ${DATA('O.DATA_REFER_FATUR')} AS DATA_REFER_FATUR,
				${DATA('O.DATA_LANCAMENTO')} AS DATA_LANCAMENTO, ${DATA('O.DATA_VENCIMENTO')} AS DATA_VENCIMENTO, ${DATA('O.DATA_PGTO_INICIAL')} AS DATA_PGTO_INICIAL,
				${DATA('O.DATA_PGTO_FINAL')} AS DATA_PGTO_FINAL, ${TODOS_TIPOS.map((k) => `O.${k}`).join(', ')},
				IFNULL(O.LIG_ID_PLANO_FINANCEIRO, 0) AS LIG_ID_PLANO_FINANCEIRO, IFNULL(O.LIG_ID_TIPO_RECEBIMENTO, 0) AS LIG_ID_TIPO_RECEBIMENTO,
				IFNULL(O.LIG_ID_CENTROCUSTO, 0) AS LIG_ID_CENTROCUSTO
			From ordens_contrato_adm O Where O.ID_ORDEM = :codigo ${filtroFilial} FOR UPDATE`, { codigo });
		if (!ordem) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${codigo} não encontrada.`);
		for (const k of TODOS_TIPOS) ordem[k] = txt(ordem[k]) === 'S' ? 'S' : 'N';
		const situacaoAntes = txt(ordem.SITUACAO) || 'A';
		if (!conferencia && situacaoAntes === 'F') throw new ErroOrdem('em_uso', 'Esta Ordem já foi faturada definitivamente!');
		if (!conferencia && situacaoAntes === 'C') throw new ErroOrdem('em_uso', `A ordem ${codigo} está cancelada e não pode ser faturada.`);
		if (!TODOS_TIPOS.some((k) => ordem[k] === 'S')) {
			throw new ErroOrdem('invalido', 'A ordem não tem nenhum tipo de item marcado.', { erros: ['Marque ao menos um tipo de item na ordem.'] });
		}
		const hoje = hojeLocal();
		const logs = [];
		const avisos = [];

		// Outra ordem já faturada hoje
		if (!conferencia) {
			const hojeFat = await consultar(t, 'Select ID_ORDEM From ordens_contrato_adm Where SITUACAO = \'F\' And DATA_FATURAMENTO = :hoje', { hoje });
			if (hojeFat.length) {
				const lista = hojeFat.map((o) => int(o.ID_ORDEM));
				if (!confirmar) {
					throw new ErroOrdem('em_uso', `Ops! Hoje já foi faturado a ordem nr. ${lista.join(', ')} ! Tem certeza que deseja continuar ?`,
						{ confirmar: true, ordens_faturadas_hoje: lista });
				}
				logs.push(['5', `IMOBILIARIA: USUARIO OPTOU POR FATURAR MAIS DE UM FATURAMENTO DE REPASSE NO MESMO DIA! Ordens faturadas nesta data: ${[...lista, codigo].join(', ')}. `]);
			}
		}

		// Parâmetros da imobiliária da filial
		const parametros = await prenota.parametrosDaFilial(t, ordem.LIG_ID_FILIAL);
		const faltando = [];
		if (parametros.codRepasse === 0) faltando.push('O código padrão do serviço de repasse não foi configurado em parametros gerais!');
		if (parametros.codRepasseBruto === 0) faltando.push('O código padrão do serviço de repasse bruto não foi configurado em parametros gerais!');
		if (parametros.codIR === 0) faltando.push('O código padrão do imposto de renda do proprietário não foi configurado em parametros gerais!');
		if (parametros.codResSperata === 0) faltando.push('O código padrão do Res Sperata não foi configurado em parametros gerais!');
		if (faltando.length) throw new ErroOrdem('invalido', faltando.join(' '), { erros: faltando });

		const nf = await dadosDaNota(t, ordem, opcoes, avisos);
		const antes = await resumoMovimento(t, codigo);
		const c = {
			t, o: ordem, p: parametros, definitivo, def: definitivo ? 'S' : 'N', sit: definitivo ? 'F' : 'P', usuario, hoje,
			ano: Number(dataGravar(ordem.DATA_VENCIMENTO).slice(0, 4)), mes: Number(dataGravar(ordem.DATA_VENCIMENTO).slice(5, 7)),
			avisos, logs, pendencias: [], cache: new Map(), processados: new Set(), lancamentos: [], titulos: [], pagosSemTaxa: new Set(),
		};

		if (conferencia) {
			// Só scripts de conferência (base de teste): desfaz o que o faturamento anterior gravou para refazer
			await executar(t, 'Delete from mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :codigo', { codigo });
			await executar(t, 'Delete from prenota_servico Where LIG_ID_ORDEM_ADM = :codigo', { codigo });
			const lig = await consultar(t, 'Select LIG_CODIGO_CT_PAGAR, LIG_CODIGO_CT_RECEB_GERADOR, LIG_ID_PRENOTA, LIG_ID_MVTO_ADM From contrato_adm_ct_pagar Where LIG_ID_ORDEM_ADM = :codigo', { codigo });
			const pagar = lig.map((l) => int(l.LIG_CODIGO_CT_PAGAR)).filter((x) => x > 0);
			if (pagar.length) await executar(t, `Delete from ${FIN()}.ct_pagar Where CODIGO IN (:pagar)`, { pagar });
			const receb = lig.filter((l) => int(l.LIG_CODIGO_CT_PAGAR) === 0 && int(l.LIG_CODIGO_CT_RECEB_GERADOR) > 0).map((l) => int(l.LIG_CODIGO_CT_RECEB_GERADOR));
			if (receb.length) await executar(t, `Delete from ${FIN()}.ct_receb Where CODIGO IN (:receb)`, { receb });
			await executar(t, 'Delete from contrato_adm_ct_pagar Where LIG_ID_ORDEM_ADM = :codigo', { codigo });
		}

		// Limpeza (a prévia é sempre refeita do zero; o definitivo também apaga a prévia)
		await executar(t, 'Delete from mvto_contrato_adm Where DEFINITIVO <> \'S\' And LIG_ID_ORDEM_ADM = :codigo', { codigo });
		await executar(t, 'Update contrato_adm_extras Set SITUACAO = \'A\', LIG_ID_MVTO_ADM = 0 Where LIG_ID_ORDEM_ADM = :codigo', { codigo });
		await executar(t, 'Update locacao_ct_receb Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_REPASSE = 0 Where LIG_ID_ORDEM_CONTRATO_ADM = :codigo', { codigo });
		await executar(t, 'Update mvto_locacoes Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_ADM = 0 Where LIG_ID_ORDEM_ADM = :codigo', { codigo });
		await executar(t, 'Update locacao_parcelas Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_ADM = 0 Where LIG_ID_ORDEM_ADM = :codigo', { codigo });

		if (ordem.CONSIDERAR_ALUGUEL_GARANTIDO === 'S') await faturarGarantidos(c);
		if (ordem.DECIMO_TERCEIRO === 'S') await faturarTitulos(c, 'decimos');
		if (ordem.CONSIDERAR_TITULOS === 'S' || ordem.DECIMO_TERCEIRO === 'S') await faturarTitulos(c, 'recebidos');
		if (ordem.DECIMO_TODOS === 'S') await faturarTitulos(c, 'decimo_todos');
		if (ordem.REPASSAR_LUVAS === 'S') await faturarRepasseLuvas(c);
		if (ordem.REPASSAR_FATURLOJA === 'S') await faturarRepasseFaturLoja(c);
		if (ordem.REPASSAR_EXTRAS === 'S') await repasseExtras(c);
		if (ordem.CONSIDERAR_EXTRAS === 'S') await faturarExtras(c);
		if (ordem.REPASSAR_CANCELADOS === 'S') await faturarRepasseCancelados(c);

		if (c.pendencias.length) {
			throw new ErroOrdem('invalido', 'O faturamento não foi feito: há proprietários sem o percentual da taxa administrativa. Corrija os contratos de administração e fature de novo.',
				{ erros: c.pendencias, avisos: c.avisos });
		}

		// Pré-nota e títulos
		let ultimoTitulo = 0;
		let prenotas = { qtd: 0 };
		if (TIPOS_NOTA.some((k) => ordem[k] === 'S')) {
			prenotas = await prenota.gerarPreNotas(t, ordem, { definitivo, nf, comJuros: parametros.comJuros, comMulta: parametros.comMulta });
			avisos.push(...prenotas.avisos);
			logs.push(...prenotas.logs);
			if (definitivo) ultimoTitulo = await gerarContasPagarAluguel(c);
		}
		if ((ordem.CONSIDERAR_EXTRAS === 'S' || ultimoTitulo === 0) && definitivo) await gerarContasPagarExtras(c);

		const total = await calcularTotal(t, codigo);
		await executar(t, 'Update ordens_contrato_adm Set SITUACAO = :sit, DATA_FATURAMENTO = :hoje, TOTAL_VALOR = :total Where ID_ORDEM = :codigo',
			{ sit: c.sit, hoje, total: calc.dec2s(total), codigo });
		// AtualizarLigacoes do desktop: o WHERE (LIG_ID_ORDEM_ADM = ordem e LIG_ID_ORDEM_ADM = 0) nunca é verdadeiro; não altera nada e não é repetido aqui
		if (definitivo) logs.push(['5', `IMOBILIARIA - FATURAMENTO REPASSE DEFINITIVO  ${codigo}`]);

		const depois = await resumoMovimento(t, codigo);
		const pagar = c.titulos.filter((x) => x.tipo === 'pagar');
		const receber = c.titulos.filter((x) => x.tipo === 'receber');
		const movimento = { qtd: depois.lancamentos, total, ir: depois.ir, taxa: depois.taxa };
		const resultado = {
			codigo,
			situacao: c.sit,
			movimento,
			prenotas: { qtd: prenotas.qtd || 0 },
			titulos: {
				pagar: pagar.length, receber: receber.length,
				valor: calc.dec2(c.titulos.reduce((s, x) => s + (x.tipo === 'pagar' ? x.valor : -x.valor), 0)),
				lista: c.titulos,
			},
			nf: { filial: nf.filial, transacao: nf.transacao, serie: nf.serie, plano_financeiro: nf.plano },
			avisos,
			logs,
			antes,
			depois,
		};
		if (!movimento.qtd) avisos.push('Nenhum lançamento foi gerado para a ordem. Confira os itens ligados a ela, os contratos de administração e os proprietários.');
		resultado.message = definitivo
			? `Ordem ${codigo} faturada: ${movimento.qtd} lançamento(s), ${resultado.prenotas.qtd} pré-nota(s), ${pagar.length} título(s) a pagar${receber.length ? ` e ${receber.length} a receber` : ''}.`
			: `Prévia da ordem ${codigo} gerada: ${movimento.qtd} lançamento(s) e ${resultado.prenotas.qtd} pré-nota(s).`;
		return resultado;
	};

	if (opcoes.transaction) return executarFaturamento(opcoes.transaction);
	return principal.transaction((t) => executarFaturamento(t));
}

/** Pré-notas da ordem (GerarPreNotaServico), para o "Recalcular pré-nota": ver ordem_repasse_prenota.js. */
const { gerarPreNotas } = prenota;

module.exports = { faturar, gerarPreNotas, calcularTotal, dadosDaNota };
