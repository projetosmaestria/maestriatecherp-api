const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const ordens = require('./ordem_locacao');
const calc = require('./ordem_locacao_calculo');

/*
 * Imobiliária > Ordens de Faturamento > Aluguéis: faturamento PRÉVIO (455.06) e DEFINITIVO (455.07) da ordem, com o
 * mesmo resultado do SAX desktop (IMOBILIARIA/forms_consulta/u_consultaordenslocacoes.pas btnFaturarClick e as rotinas
 * Faturamento, FaturarDecimo, FaturarFaturLoja, FaturarExtras, GerarContasReceber, GerarContasReceberSemRepasse,
 * AtualizarLocacaoParcelas e GerarAgrupamentoDuplicatas; data_module/u_dm_ordens_locacoes.pas GravarMovimentoLocacao,
 * GravarMvtoIR_EMPRESA_ASSUME, GravarContasAReceber, LigacaoCt_RecebcomMvto, CalculoImposto2026 e as Busca*). Fonte
 * conferido: newsax develop 03f9edcbf (17/11/2026).
 *
 * As consultas são as do desktop (mesmo SQL, mesma ordem de leitura) e as variáveis que o desktop mantém entre um
 * registro e outro (iParcela, iTipoRecebimento, sHistorico, o SQL do sqlRepasse...) ficam no objeto `st`, para os casos
 * de borda saírem iguais. Contas do RoundTo e formatação: ordem_locacao_calculo.js.
 *
 * Diferenças em relação ao desktop:
 *   - tudo numa transação só, inclusive o agrupamento aluguel + 13º (o desktop agrupa depois do commit, numa etapa à
 *     parte); trava da ordem (SELECT ... FOR UPDATE) contra dois faturamentos simultâneos;
 *   - parâmetros de serviço que faltam na filial voltam todos juntos (422); ordem cancelada também não fatura (409);
 *   - quando nada é gerado (nenhum lançamento), a transação é desfeita e a resposta é 422 (o desktop confirmava a limpeza
 *     do movimento anterior e deixava a ordem na situação em que estava);
 *   - mensagens que o desktop só mostrava (quota diferente no contrato de administração, ligação não gerada) voltam em
 *     `avisos`; o log do desktop (tabela log) é gravado pelo controller depois do commit;
 *   - número do agrupamento: maior AGRUP_DESTINO ou AGRUP_ORIGEM + 1, com a mesma trava nomeada do agrupamento de títulos
 *     (services/financeiro/agrupamento.js); o desktop olhava só AGRUP_DESTINO;
 *   - títulos novos com DATA_PGTO 0000-00-00 e COD_CAIXA 0 (o desktop gravava a data zero do Delphi e o caixa aberto do
 *     usuário, que nas bases conferidas é sempre 0); TIPO_EQUIFAX da empresa da ordem (o desktop usava a empresa logada);
 *   - BuscaIdImovelContrato e BuscaIdImovelLocacao (imóvel do lançamento quando a locação tem vários imóveis do mesmo
 *     proprietário) usam "Limit 1" sem ordem no desktop; aqui a ordem é explícita (menor contrato ativo / menor imóvel),
 *     que é o que o desktop gravou em todas as ordens conferidas (o resultado sem ordem muda com os índices do banco);
 *   - o SQL do sqlRepasse que o desktop reaproveita entre ordens da mesma sessão (FaturarExtras de loja própria) começa
 *     sempre como o do data module; numa sessão em que outra ordem foi faturada antes, o desktop podia usar outro texto.
 * Conferência contra o desktop: scripts/conferir_faturamento_ordens.js (só a base de teste, tudo em ROLLBACK).
 */

const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;

const consultar = (t, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
const executar = (t, sql, replacements = {}) => principal.query(sql, { replacements, transaction: t });
async function inserir(t, sql, replacements = {}) {
	const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, transaction: t });
	return Number(id) || 0;
}

const num = (v) => Number(v) || 0;
const int = (v) => Math.trunc(Number(v) || 0);
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? ''));
const hojeLocal = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
/** Data como o Delphi grava (TDate 0 = 30/12/1899). */
const dataGravar = (d) => {
	const t = String(d ?? '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !t.startsWith('0000') ? t : '1899-12-30';
};
const DATA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;

const ErroOrdem = ordens.ErroOrdem;

// ------------------------------------------------------------------ SQL do desktop

const SQL_LOCACOES = `Select A.LIG_ID_LOCACAO, COUNT(*) AS CONTADOR, A.PARCELA From locacao_parcelas A
	Where A.LIG_ID_ORDEM = :ordem And A.SITUACAO NOT IN ('F', 'C') Group by A.LIG_ID_LOCACAO`;

const SQL_PROP_LOCA = () => `Select A.LIG_ID_LOCACAO, B.LIG_CODIGO_SOCIO, MAX(B.QUOTA_SOCIO) AS QUOTA_SOCIO, MAX(t.TIPOADM) AS TIPOADM,
		MAX(F.NOME_FANTASIA) AS N_FANTASIA, MAX(F.RAZAO_SOCIAL) AS N_NOME_PROPRIETARIO, MAX(F.CNPJ) AS CNPJ, MAX(F.FIS_JUR) AS FIS_JUR
	From locacao_imoveis A
	Left join box_socios B on B.LIG_ID_BOX = A.LIG_ID_IMOVEL
	Left Join ${PUB()}.cad_forn F on F.CODIGO = B.LIG_CODIGO_SOCIO
	Left join boxes D on D.ID_BOX = A.LIG_ID_IMOVEL
	Left join box_tipoadmin t on t.ID_TIPO = D.LIG_ID_TIPOADMIN
	Where A.LIG_ID_LOCACAO = :locacao
	Group by A.LIG_ID_LOCACAO, B.LIG_CODIGO_SOCIO
	UNION distinct
	Select A.LIG_ID_LOCACAO, B.lig_id_proprietario AS LIG_CODIGO_SOCIO, MAX(B.QUOTA) as QUOTA_SOCIO, MAX(t.TIPOADM) AS TIPOADM,
		MAX(F.NOME_FANTASIA) AS N_FANTASIA, MAX(F.RAZAO_SOCIAL) AS N_NOME_PROPRIETARIO, MAX(F.CNPJ) AS CNPJ, MAX(F.FIS_JUR) AS FIS_JUR
	From locacao_imoveis A
	Inner join contrato_adm c on c.lig_id_imovel = A.lig_id_imovel
	Left join contrato_adm_repasse B on B.lig_id_contrato = c.id_contrato
	Left Join ${PUB()}.cad_forn F on F.CODIGO = B.lig_id_proprietario
	Left join boxes D on D.ID_BOX = A.LIG_ID_IMOVEL
	Left join box_tipoadmin t on t.ID_TIPO = D.LIG_ID_TIPOADMIN
	Where A.LIG_ID_LOCACAO = :locacao And c.ATIVO = 'True'
	Group by A.LIG_ID_LOCACAO, B.lig_id_proprietario`;

const SQL_TAXA_PROP = `Select A.LIG_ID_LOCACAO, B.LIG_CODIGO_SOCIO, MAX(B.QUOTA_SOCIO) AS QUOTA_SOCIO, MAX(B.TAXA_DECIMO_PERC) AS TAXA_DECIMO_PERC,
		MAX(Coalesce(D.PERC_TAXA_ADM, 0)) as PERC_TAXA_ADM
	From locacao_imoveis A
	Left join box_socios B on B.LIG_ID_BOX = A.LIG_ID_IMOVEL
	Left join contrato_adm C on C.LIG_ID_IMOVEL = A.LIG_ID_IMOVEL And C.ATIVO = 'True'
	Left join contrato_adm_repasse D on D.LIG_ID_CONTRATO = C.ID_CONTRATO And D.LIG_ID_PROPRIETARIO = B.LIG_CODIGO_SOCIO
	Where A.LIG_ID_LOCACAO = :locacao And B.LIG_CODIGO_SOCIO = :socio
	Group by A.LIG_ID_LOCACAO, B.LIG_CODIGO_SOCIO`;

const BASE_CALCULO = (filtroParcela) => `Select LP.LIG_ID_LOCACAO, MIN(LP.LIG_ID_IMOVEL) AS LIG_ID_IMOVEL, MAX(LP.LIG_TIPO_RECEBIMENTO) AS LIG_TIPO_RECEBIMENTO,
		LP.PARCELA, ${DATA('MIN(LP.DATA_INICIAL_CALCULO)')} AS DATA_INICIAL_CALCULO, SUM(LP.VALOR) AS TOTAL_PARCELA,
		SUM(LP.VALOR_BRUTO) AS TOTAL_ALUGUEL, SUM(LP.VALOR_DESCONTO) AS TOTAL_DESCONTO
	From locacao_parcelas LP
	left join locacao_imoveis im on im.LIG_ID_LOCACAO = LP.LIG_ID_LOCACAO and im.LIG_ID_IMOVEL = LP.LIG_ID_IMOVEL
	Left join box_socios so on so.LIG_ID_BOX = LP.LIG_ID_IMOVEL
	Where LP.ID_CONTROLE <> 0 And LP.LIG_ID_ORDEM = :ordem And LP.LIG_ID_LOCACAO = :locacao And so.LIG_CODIGO_SOCIO = :socio
	${filtroParcela ? 'And LP.PARCELA = :parcela' : ''}
	Group by LP.LIG_ID_LOCACAO, LP.PARCELA, so.LIG_CODIGO_SOCIO`;

const SQL_EXTRAS = () => `Select A.LIG_ID_LOCACAO, A.LIG_ID_SERVICO, A.DEB_CRE, A.SOMA_BASE_IR, MAX(A.SITUACAO) AS SITUACAO, A.REPASSAR,
		SUM(A.VALOR_EXTRA) As TOTAL_EXTRA, MAX(S.APLICACAO) AS N_NOME_SERVICO
	From locacao_extras A
	Left join ${PUB()}.cad_serv S on S.CODIGO = A.LIG_ID_SERVICO
	left join locacao_imoveis im on im.LIG_ID_LOCACAO = A.LIG_ID_LOCACAO and im.LIG_ID_IMOVEL = A.LIG_ID_IMOVEL
	Left join box_socios so on so.LIG_ID_BOX = A.LIG_ID_IMOVEL
	Where A.LIG_ID_ORDEM = :ordem And A.LIG_ID_LOCACAO = :locacao And A.SITUACAO IN ('A', 'P') AND so.LIG_CODIGO_SOCIO = :socio
	Group by A.LIG_ID_LOCACAO, A.LIG_ID_SERVICO, A.DEB_CRE, A.SOMA_BASE_IR, A.REPASSAR, so.LIG_CODIGO_SOCIO`;

const SQL_BASE_DECIMO = `Select LP.LIG_ID_LOCACAO, MIN(LP.LIG_ID_IMOVEL) AS LIG_ID_IMOVEL, LP.PARCELA,
		${DATA('MIN(LP.DATA_INICIAL_PERIODO)')} AS DATA_INICIAL_PERIODO, SUM(LP.VALOR) AS TOTAL_PARCELA, SUM(LP.VALOR) AS TOTAL_ALUGUEL,
		SUM(LP.VALOR * so.QUOTA_SOCIO) / 100 AS TOTAL_DECIMO_QUOTA, SUM(LP.VALOR * so.QUOTA_SOCIO * so.TAXA_DECIMO_PERC) / 10000 AS TOTAL_TAXA_DECIMO
	From locacao_decimo LP
	left join locacao_imoveis im on im.LIG_ID_LOCACAO = LP.LIG_ID_LOCACAO and im.LIG_ID_IMOVEL = LP.LIG_ID_IMOVEL
	Left join box_socios so on so.LIG_ID_BOX = LP.LIG_ID_IMOVEL
	Where LP.ID_CONTROLE <> 0 And LP.LIG_ID_ORDEM = :ordem AND LP.LIG_ID_LOCACAO = :locacao AND so.LIG_CODIGO_SOCIO = :socio
	Group by LP.LIG_ID_LOCACAO, LP.PARCELA, so.LIG_CODIGO_SOCIO`;

// sqlRepasse do data module (DFM), o do FaturarExtras para loja administrada e o "sem repasse" (loja própria)
const REPASSE_DFM = () => `Select A.LIG_ID_BOX AS LIG_ID_IMOVEL, A.LIG_CODIGO_SOCIO AS LIG_ID_PROPRIETARIO, A.QUOTA_SOCIO AS QUOTA, A.TAXA_DECIMO_PERC,
		Coalesce(B.ID_CONTRATO,0) As LIG_ID_CONTRATO, C.NUMERO AS N_NOME_BOX, Coalesce(D.PERC_TAXA_ADM, 0) as PERC_TAXA_ADM,
		F.NOME_FANTASIA AS N_FANTASIA, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ, F.FIS_JUR
	From box_socios A
	Left join contrato_adm B on B.LIG_ID_IMOVEL = A.LIG_ID_BOX
	Left join contrato_adm_repasse D on D.LIG_ID_CONTRATO = B.ID_CONTRATO And D.LIG_ID_PROPRIETARIO = A.LIG_CODIGO_SOCIO
	Left Join boxes C on C.ID_BOX = A.LIG_ID_BOX
	Left Join ${PUB()}.cad_forn F on F.CODIGO = A.LIG_CODIGO_SOCIO
	Where A.LIG_ID_BOX = :ID_IMOVEL and B.ATIVO = 'True'`;
const REPASSE_ADMINISTRADA = () => REPASSE_DFM().replace(':ID_IMOVEL', ':BOX');
const REPASSE_SEM = () => `Select A.LIG_ID_BOX AS LIG_ID_IMOVEL, A.LIG_CODIGO_SOCIO AS LIG_ID_PROPRIETARIO, A.QUOTA_SOCIO AS QUOTA, A.TAXA_DECIMO_PERC,
		0 As LIG_ID_CONTRATO, C.NUMERO AS N_NOME_BOX, 0 as PERC_TAXA_ADM, F.NOME_FANTASIA AS N_FANTASIA, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ, F.FIS_JUR
	From box_socios A
	Left Join boxes C on C.ID_BOX = A.LIG_ID_BOX
	Left Join ${PUB()}.cad_forn F on F.CODIGO = A.LIG_CODIGO_SOCIO
	Where A.LIG_ID_BOX = :ID_IMOVEL `;
// sSql do FaturarFaturLoja (sem parâmetro: o imóvel vai no texto)
const REPASSE_FATURLOJA = (imovel, repassar) => (repassar === 'N'
	? `Select A.LIG_ID_BOX AS LIG_ID_IMOVEL, A.LIG_CODIGO_SOCIO AS LIG_ID_PROPRIETARIO, A.QUOTA_SOCIO AS QUOTA, A.TAXA_DECIMO_PERC,
		0 AS LIG_ID_CONTRATO, C.NUMERO AS N_NOME_BOX, 0.00 as PERC_TAXA_ADM, F.NOME_FANTASIA AS N_FANTASIA, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ, F.FIS_JUR
	From box_socios A
	Left Join boxes C on C.ID_BOX = A.LIG_ID_BOX
	Left Join ${PUB()}.cad_forn F on F.CODIGO = A.LIG_CODIGO_SOCIO
	Where A.LIG_ID_BOX = ${int(imovel)} and C.ATIVO = 'True' `
	: `Select A.LIG_ID_BOX AS LIG_ID_IMOVEL, A.LIG_CODIGO_SOCIO AS LIG_ID_PROPRIETARIO, A.QUOTA_SOCIO AS QUOTA, A.TAXA_DECIMO_PERC,
		Coalesce(B.ID_CONTRATO,0) As LIG_ID_CONTRATO, C.NUMERO AS N_NOME_BOX, Coalesce(D.PERC_TAXA_ADM, 0) as PERC_TAXA_ADM,
		F.NOME_FANTASIA AS N_FANTASIA, F.RAZAO_SOCIAL AS N_NOME_PROPRIETARIO, F.CNPJ, F.FIS_JUR
	From box_socios A
	Left join contrato_adm B on B.LIG_ID_IMOVEL = A.LIG_ID_BOX
	Left join contrato_adm_repasse D on D.LIG_ID_CONTRATO = B.ID_CONTRATO And D.LIG_ID_PROPRIETARIO = A.LIG_CODIGO_SOCIO
	Left Join boxes C on C.ID_BOX = A.LIG_ID_BOX
	Left Join ${PUB()}.cad_forn F on F.CODIGO = A.LIG_CODIGO_SOCIO
	Where A.LIG_ID_BOX = ${int(imovel)} and B.ATIVO = 'True' and C.ATIVO = 'True' `);

// ------------------------------------------------------------------ contexto de uma execução

function novoContexto(t, ordem, parametros, { definitivo, usuario, tabelasIR }) {
	const { ano, mes } = calc.competenciaAnterior(ordem.DATA_REFER_FATUR);
	return {
		t, o: ordem, p: parametros, ano, mes, definitivo, def: definitivo ? 'S' : 'N', sit: definitivo ? 'F' : 'P', usuario: int(usuario),
		tabelasIR, hoje: hojeLocal(), avisos: [], logs: [], cache: new Map(),
		// Campos do form/data module que o desktop reaproveita entre registros
		st: {
			iParcela: 0, iTipoRecebimento: 0, sHistorico: '', sDetalhesExtra: '', fTotValorIR: 0, fAliquotaIR: 0,
			bAgruparDecimo: false, iContagemAgruparDecimo: 0, baseCalculoTipoRec: 0,
			// Texto atual do sqlRepasse do data module: 'dfm' (como abre o form), 'administrada' ou o SQL do faturamento de loja
			repasse: { tipo: 'dfm', sql: null }, ultimoRepasse: [],
		},
		titulos: [],
	};
}

const ordemId = (c) => int(c.o.ID_ORDEM);
const sufixoOrdem = (c) => ` Ordem: ${ordemId(c)}`;

/** Consulta guardada na execução (cadastros que não mudam durante o faturamento). */
async function guardado(c, chave, buscar) {
	if (!c.cache.has(chave)) c.cache.set(chave, await buscar());
	return c.cache.get(chave);
}

// ------------------------------------------------------------------ Busca* do data module

const imoveisAgrupados = (c, locacao) => guardado(c, `imoveis:${locacao}`, async () => {
	const linhas = await consultar(c.t, `Select a.lig_id_locacao, a.lig_id_imovel, b.numero as n_nome_imovel from locacao_imoveis a
		Left join boxes b on b.id_box = a.lig_id_imovel Where a.lig_id_locacao = :locacao Order by b.numero`, { locacao });
	return linhas.map((l) => txt(l.n_nome_imovel)).join(',');
});

const locatario = (c, locacao) => guardado(c, `locatario:${locacao}`, async () => {
	const [l] = await consultar(c.t, `Select a.lig_id_locatario, c.nome as n_nome_locatario, c.cpf, c.FIS_JUR, c.VENDEDOR from locacoes a
		Left join ${PUB()}.cad_clie c on c.codigo = a.lig_id_locatario where a.id_locacao = :locacao`, { locacao });
	return l ? { codigo: int(l.lig_id_locatario), nome: `${txt(l.n_nome_locatario)} ${txt(l.cpf)}`, fisJur: txt(l.FIS_JUR), vendedor: int(l.VENDEDOR) }
		: { codigo: 0, nome: '', fisJur: '', vendedor: 0 };
});

const tipoLoja = (c, imovel) => guardado(c, `tipoloja:${imovel}`, async () => {
	const [l] = await consultar(c.t, `Select A.LIG_ID_TIPOADMIN, B.TIPOADM from boxes A inner join box_tipoadmin B on B.ID_TIPO = A.LIG_ID_TIPOADMIN
		Where A.ID_BOX = :imovel`, { imovel: int(imovel) });
	return l ? txt(l.TIPOADM) : '';
});
const repassarPorLoja = async (c, imovel) => ((await tipoLoja(c, imovel)) === 'A' ? 'S' : 'N');

const idImovelLocacao = (c, locacao, proprietario) => guardado(c, `imovloc:${locacao}:${proprietario}`, async () => {
	const [l] = await consultar(c.t, `Select a.lig_id_imovel from locacao_imoveis a left join box_socios b on b.lig_id_box = a.lig_id_imovel
		Where a.lig_id_locacao = :locacao and b.lig_codigo_socio = :proprietario Order by a.lig_id_imovel Limit 1`, { locacao, proprietario: int(proprietario) });
	return l ? int(l.lig_id_imovel) : 0;
});

const idImovelContrato = (c, locacao, proprietario) => guardado(c, `imovcont:${locacao}:${proprietario}`, async () => {
	const [l] = await consultar(c.t, `Select a.lig_id_imovel, b.id_contrato from locacao_imoveis a
		left join contrato_adm b on b.lig_id_imovel = a.lig_id_imovel and b.ativo = 'True'
		left join contrato_adm_repasse c on c.lig_id_contrato = b.id_contrato
		Where a.lig_id_locacao = :locacao and c.lig_id_proprietario = :proprietario Order by b.id_contrato Limit 1`, { locacao, proprietario: int(proprietario) });
	return l ? int(l.lig_id_imovel) : 0;
});

const tipoRecebimentoParcela = (c, parcela, locacao) => guardado(c, `tiprec:${parcela}:${locacao}`, async () => {
	const [l] = await consultar(c.t, 'Select LIG_TIPO_RECEBIMENTO from locacao_parcelas Where lig_id_locacao = :locacao And parcela = :parcela',
		{ locacao, parcela: int(parcela) });
	return l ? int(l.LIG_TIPO_RECEBIMENTO) : 0;
});

const ultimaParcela = (c, locacao) => guardado(c, `ultima:${locacao}`, async () => {
	const [l] = await consultar(c.t, 'Select max(parcela) AS ultima from locacao_parcelas Where lig_id_locacao = :locacao', { locacao: int(locacao) });
	return l ? int(l.ultima) : 0;
});

const vencimentoParcela = (c, parcela, locacao) => guardado(c, `vencp:${parcela}:${locacao}`, async () => {
	const [l] = await consultar(c.t, `Select ${DATA('vencimento')} AS vencimento from locacao_parcelas Where lig_id_locacao = :locacao And parcela = :parcela`,
		{ locacao, parcela: int(parcela) });
	return l ? l.vencimento : null;
});

const vencimentoDecimo = (c, parcela, locacao) => guardado(c, `vencd:${parcela}:${locacao}`, async () => {
	const [l] = await consultar(c.t, `Select ${DATA('vencimento')} AS vencimento from locacao_decimo Where lig_id_locacao = :locacao And parcela = :parcela`,
		{ locacao, parcela: int(parcela) });
	return l ? l.vencimento : null;
});

const contaPersonalizada = (c, locacao, servico, proprietario) => guardado(c, `conta:${locacao}:${servico}:${proprietario}`, async () => {
	const [l] = await consultar(c.t, `Select DISTINCT LIG_ID_CONTA From locacao_contab_contas Where LIG_ID_LOCACAO = :locacao
		And LIG_ID_SERVICO = :servico And LIG_ID_PROPRIETARIO = :proprietario`, { locacao: int(locacao), servico: int(servico), proprietario: int(proprietario) });
	return l ? int(l.LIG_ID_CONTA) : 0;
});

const vendedorCliente = (c, cliente) => guardado(c, `vendedor:${cliente}`, async () => {
	const [l] = await consultar(c.t, `Select VENDEDOR From ${PUB()}.cad_clie Where CODIGO = :cliente`, { cliente: int(cliente) });
	return l ? int(l.VENDEDOR) : 0;
});

const empresa = (c, filial) => guardado(c, `empresa:${filial}`, async () => {
	const [l] = await consultar(c.t, 'select razao_social, cnpj, TIPO_EQUIFAX from empresas where filial = :filial', { filial: int(filial) });
	return { razao: l ? txt(l.razao_social) : '', cnpj: l ? txt(l.cnpj) : '', equifax: l && ['0', '1', '2'].includes(String(l.TIPO_EQUIFAX)) ? String(l.TIPO_EQUIFAX) : '0' };
});

/** Tabelas do IR (redução e alíquotas) vigentes no mês da referência da ordem, lidas uma vez. */
async function tabelasIR(t, dataRefer) {
	const final = String(dataRefer).slice(0, 10);
	const inicial = `${final.slice(0, 8)}01`;
	const [r] = await consultar(t, `Select ID, VALOR_REDUCAO, INDICE_REDUCAO From tabela_reducao Where VIGENCIA_INICIAL <= :inicial and VIGENCIA_FINAL >= :final
		order by VIGENCIA_INICIAL desc, ID desc limit 1`, { inicial, final });
	let reducao = null;
	if (r) {
		const faixas = await consultar(t, 'Select F.FAIXA, F.REND_TRIBUTAVEL_INICIAL, F.REND_TRIBUTAVEL_FINAL, F.DEDUCAO, F.ALIQUOTA From tabela_reducao_faixas F Where F.TABELA = :tabela order by FAIXA',
			{ tabela: int(r.ID) });
		reducao = { valor: num(r.VALOR_REDUCAO), indice: num(r.INDICE_REDUCAO), faixas: faixas.map((f) => ({ final: num(f.REND_TRIBUTAVEL_FINAL), deducao: num(f.DEDUCAO) })) };
	}
	const [i] = await consultar(t, 'Select ID_TABELA From tabela_irpf Where DATA_VIGENCIA_INICIAL <= :inicial and DATA_VIGENCIA_FINAL >= :final', { inicial, final });
	let irpf = null;
	if (i) {
		const faixas = await consultar(t, 'Select F.FAIXA, F.VALOR_INICIAL, F.VALOR_FINAL, F.ALIQUOTA, F.DEDUCAO From tabela_irpf_faixas F Where F.LIG_ID_TABELA = :tabela Order by F.FAIXA',
			{ tabela: int(i.ID_TABELA) });
		irpf = { id: int(i.ID_TABELA), faixas: faixas.map((f) => ({ faixa: int(f.FAIXA), inicial: num(f.VALOR_INICIAL), final: num(f.VALOR_FINAL), aliquota: num(f.ALIQUOTA), deducao: num(f.DEDUCAO) })) };
	}
	return { reducao, irpf };
}

function calcularIR(c, base) {
	const r = calc.calcularImposto2026(base, c.tabelasIR);
	c.st.fAliquotaIR = r.aliquota;
	return r.valor;
}

// ------------------------------------------------------------------ gravações (data module)

/** GravarMovimentoLocacao: inclui o lançamento em mvto_locacoes e devolve o ID_CONTROLE. */
async function gravarMovimento(c, m) {
	let dataRefer = `${calc.pad(c.mes, 2)}/${calc.pad(c.ano, 4)}`;
	if (m.tipo === 'P') {
		const tabela = m.decimo === 'S' ? 'locacao_decimo' : 'locacao_parcelas';
		const coluna = m.decimo === 'S' ? 'LP.DATA_INICIAL_PERIODO' : 'LP.DATA_INICIAL_CALCULO';
		const [l] = await consultar(c.t, `Select LP.LIG_ID_LOCACAO, ${DATA(coluna)} as DATA_INICIAL_CALCULO, LP.LIG_ID_IMOVEL, LP.PARCELA From ${tabela} LP
			Where LP.ID_CONTROLE <> 0 And LP.LIG_ID_ORDEM = :ordem And LP.LIG_ID_LOCACAO = :locacao And LP.LIG_ID_IMOVEL = :imovel`,
		{ ordem: ordemId(c), locacao: int(m.locacao), imovel: int(m.imovel) });
		if (l) dataRefer = calc.mesAno(l.DATA_INICIAL_CALCULO);
	}
	return inserir(c.t, `Insert into mvto_locacoes (EXERCICIO, COMPETENCIA, LIG_ID_LOCACAO, LIG_ID_SERVICO, LIG_ID_IMOVEL, TIPO_IMOVEL, VALOR, BASE_CALCULO_IR,
			DEB_CRE, IMOVEIS_AGRUPADOS, OBSERVACAO, DATA_LANCAMENTO, VENCIMENTO, DEFINITIVO, LIG_ID_ORDEM, TIPO_LANCAMENTO, REPASSAR, PARCELA,
			LIG_ID_PROPRIETARIO, DECIMO, VALOR_ALUGUEL, SOMA_BASE_IR, VALOR_DESCONTO, ALIQ_IRRF, TAXA_TIPO_LANCAMENTO, LIG_ID_CONTROLE_TAXA, PERC_TAXA_ADM,
			LIG_TIPO_RECEBIMENTO, DATA_REFER)
		Values (:ano, :mes, :locacao, :servico, :imovel, :tipoImovel, :valor, :base, :debCre, :agrupados, :observacao, :hoje, :vencimento, :definitivo,
			:ordem, :tipo, :repassar, :parcela, :proprietario, :decimo, :aluguel, :somaBase, :desconto, :aliquota, :taxaTipo, :controleTaxa, :percTaxa,
			:tipoRecebimento, :dataRefer)`, {
		ano: c.ano, mes: c.mes, locacao: int(m.locacao), servico: int(m.servico), imovel: int(m.imovel), tipoImovel: m.tipoImovel || 'B',
		valor: calc.dec2s(m.valor), base: calc.dec2s(m.base), debCre: m.debCre, agrupados: await imoveisAgrupados(c, int(m.locacao)),
		observacao: m.observacao, hoje: c.hoje, vencimento: dataGravar(m.vencimento), definitivo: c.def, ordem: ordemId(c), tipo: m.tipo,
		repassar: m.repassar, parcela: int(m.parcela), proprietario: int(m.proprietario), decimo: m.decimo, aluguel: calc.dec2s(m.aluguel),
		somaBase: m.somaBase, desconto: calc.dec2s(m.desconto), aliquota: calc.dec2s(m.aliquota || 0), taxaTipo: m.taxaTipo || '',
		controleTaxa: int(m.controleTaxa), percTaxa: calc.dec2s(m.percTaxa || 0), tipoRecebimento: int(m.tipoRecebimento), dataRefer,
	});
}

/** GravarMvtoIR_EMPRESA_ASSUME: IR do faturamento de loja sem repasse, assumido pela empresa (valor zero, original guardado). */
async function gravarIREmpresaAssume(c, m) {
	return inserir(c.t, `Insert into mvto_locacoes (EXERCICIO, COMPETENCIA, LIG_ID_LOCACAO, LIG_ID_SERVICO, LIG_ID_IMOVEL, TIPO_IMOVEL, VALOR, BASE_CALCULO_IR,
			DEB_CRE, IMOVEIS_AGRUPADOS, OBSERVACAO, DATA_LANCAMENTO, VENCIMENTO, DEFINITIVO, LIG_ID_ORDEM, TIPO_LANCAMENTO, REPASSAR, PARCELA,
			LIG_ID_PROPRIETARIO, DECIMO, VALOR_ALUGUEL, SOMA_BASE_IR, VALOR_DESCONTO, ALIQ_IRRF, VALOR_ORIGINAL, BASE_ORIGINAL, EMPRESA_ASSUME, LIG_TIPO_RECEBIMENTO)
		Values (:ano, :mes, :locacao, :servico, :imovel, :tipoImovel, 0, :base, 'D', :agrupados, :observacao, :hoje, :vencimento, :definitivo,
			:ordem, 'IR', :repassar, 0, :proprietario, 'N', :aluguel, 'S', 0, :aliquota, :original, :baseOriginal, 'S', :tipoRecebimento)`, {
		ano: c.ano, mes: c.mes, locacao: int(m.locacao), servico: int(m.servico), imovel: int(m.imovel), tipoImovel: m.tipoImovel || 'B',
		base: calc.dec2s(m.base), agrupados: await imoveisAgrupados(c, int(m.locacao)), observacao: m.observacao, hoje: c.hoje,
		vencimento: dataGravar(m.vencimento), definitivo: c.def, ordem: ordemId(c), repassar: m.repassar, proprietario: int(m.proprietario),
		aluguel: calc.dec2s(m.aluguel), aliquota: calc.dec2s(m.aliquota), original: calc.dec2s(m.original), baseOriginal: calc.dec2s(m.base),
		tipoRecebimento: int(m.tipoRecebimento),
	});
}

/** GravarContasAReceber: inclui o título (em aberto) e devolve o CODIGO. */
async function gravarTitulo(c, r) {
	const emp = await empresa(c, r.filial);
	// baixas-somente-leitura: título novo nasce em aberto (VALOR_PAGO 0, DATA_PGTO zerada e COD_CAIXA 0), como GravarContasAReceber do desktop
	const codigo = await inserir(c.t, `Insert Into ${FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, VALOR, ACRESCIMO, VENCIMENTO, TIPO_EQUIFAX, HISTORICO,
			CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO, TIPO_RECEBIMENTO, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS,
			CHAVE_MVTO, PARCELA, NUM_BLOQUETO, DATA_DESCONTO, CONTA_DESCONTO, SITUACAO, INADIMPLENCIA, CARTORIO, CAUCAO, COMPETENCIA, AGRUP_ORIGEM,
			OBS_PERDIDO, COD_CAIXA, AGRUP_DESTINO)
		values (:filial, :documento, :cliente, :valor, 0, :vencimento, :equifax, :historico, :plano, 0, 0, 0, '0000-00-00', :tipo, 'N', 'N', 'N', :vendedor,
			:hoje, 0, 0, 0, :parcela, '', '0000-00-00', 0, '', '0000-00-00', '0000-00-00', '0000-00-00', :competencia, :agrupOrigem, '', 0, :agrupDestino)`, {
		filial: int(r.filial), documento: r.documento, cliente: int(r.cliente), valor: calc.dec2s(r.valor), vencimento: dataGravar(r.vencimento),
		equifax: emp.equifax, historico: Buffer.from(String(r.historico ?? ''), 'latin1'), plano: int(r.plano), tipo: int(r.tipoRecebimento),
		vendedor: int(r.vendedor), hoje: c.hoje, parcela: int(r.parcela), competencia: r.competencia, agrupOrigem: int(r.agrupOrigem), agrupDestino: int(r.agrupDestino),
	});
	c.titulos.push({ codigo, documento: r.documento, valor: calc.dec2(r.valor), agrupado: int(r.agrupOrigem) > 0 });
	c.logs.push(['1', `IMOBILIARIA - INCLUSAO NO CT_RECB, DOCUMENTO ${r.documento}, CODIGO: ${codigo} PARCELA = ${int(r.parcela)} CADASTRADO NA ORDEM DE LOCACAO = ${ordemId(c)}`]);
	return codigo;
}

/** LigacaoCt_RecebcomMvto: liga o título ao movimento (locacao_ct_receb) e grava o código do título no movimento. */
async function ligarTitulo(c, { locacao, imovel, proprietario, titulo, mvto, decimo, tipo }) {
	const linhas = await consultar(c.t, `Select A.ID_CONTROLE, A.PARCELA from mvto_locacoes A Where A.LIG_ID_ORDEM = :ordem and A.LIG_ID_LOCACAO = :locacao
		and A.LIG_ID_IMOVEL = :imovel and A.LIG_ID_PROPRIETARIO = :proprietario and A.DECIMO = :decimo and A.TIPO_LANCAMENTO = :tipo
		${int(mvto) > 0 ? 'And A.ID_CONTROLE = :mvto' : ''}`, {
		ordem: ordemId(c), locacao: int(locacao), imovel: int(imovel), proprietario: int(proprietario), decimo: String(decimo || '').trim(), tipo, mvto: int(mvto),
	});
	if (!linhas.length) return true;
	const m = linhas[0];
	await executar(c.t, `Insert into locacao_ct_receb (LIG_ID_CONTROLE_PARCELA, LIG_CODIGO_CT_RECEB, LIG_ID_MVTO_LOCA, LIG_ID_ORDEM_LOCACAO, DECIMO,
			LIG_ID_PROPRIETARIO, LIG_ID_LOCACAO, LIG_ID_IMOVEL)
		Values (:parcela, :titulo, :mvto, :ordem, :decimo, :proprietario, :locacao, :imovel)`, {
		parcela: int(m.PARCELA), titulo: int(titulo), mvto: int(m.ID_CONTROLE), ordem: ordemId(c), decimo: String(decimo || '').trim(),
		proprietario: int(proprietario), locacao: int(locacao), imovel: int(imovel),
	});
	await executar(c.t, 'update mvto_locacoes set LIG_CODIGO_CT_RECEB = :titulo Where ID_CONTROLE = :id', { titulo: int(titulo), id: int(m.ID_CONTROLE) });
	return true;
}

// ------------------------------------------------------------------ Faturamento (parcelas do aluguel)

async function faturarParcelas(c) {
	const { st } = c;
	const ordem = ordemId(c);
	const considerarExtras = c.o.CONSIDERAR_EXTRAS === 'S';
	const considerarFatur = c.o.CONSIDERAR_FATURLOJA === 'S';
	let sSomaBaseFatur = '';
	let sMesAnoRefer = '';
	st.sDetalhesExtra = '';

	let locacoes = await consultar(c.t, SQL_LOCACOES, { ordem });
	let variasParcelas = false;
	if (locacoes.length === 1 && int(locacoes[0].CONTADOR) > 1) {
		locacoes = await consultar(c.t, `Select A.LIG_ID_LOCACAO, COUNT(*) AS CONTADOR, A.PARCELA From locacao_parcelas A Where A.LIG_ID_ORDEM = :ordem
			And A.SITUACAO NOT IN ('F', 'C') group by A.PARCELA order by A.PARCELA`, { ordem });
		variasParcelas = locacoes.length > 1;
	}

	for (const loc of locacoes) {
		const locacao = int(loc.LIG_ID_LOCACAO);
		// Quota do proprietário no contrato de administração diferente do cadastro do imóvel: o desktop avisa e pula a locação
		const [divergente] = await consultar(c.t, `select a.LIG_ID_LOCACAO, b.LIG_ID_PROPRIETARIO, adm.LIG_ID_IMOVEL, b.QUOTA as QUOTA_REPASSE, adm.ATIVO,
				bs.QUOTA_SOCIO as QUOTA_BOX
			From locacao_imoveis a
			join contrato_adm adm on adm.LIG_ID_IMOVEL = a.LIG_ID_IMOVEL
			left join contrato_adm_repasse b on b.LIG_ID_CONTRATO = adm.ID_CONTRATO
			left join box_socios bs on bs.LIG_ID_BOX = adm.LIG_ID_IMOVEL and bs.LIG_CODIGO_SOCIO = b.LIG_ID_PROPRIETARIO
			where a.LIG_ID_LOCACAO = :locacao and adm.ATIVO = 'True' and b.QUOTA <> bs.QUOTA_SOCIO`, { locacao });
		if (divergente) {
			c.avisos.push(`Locação ${locacao} não faturada: a quota do proprietário ${int(divergente.LIG_ID_PROPRIETARIO)} no contrato de administração do imóvel ${int(divergente.LIG_ID_IMOVEL)} está diferente do cadastro dos proprietários do imóvel.`);
			continue;
		}

		const proprietarios = await consultar(c.t, SQL_PROP_LOCA(), { locacao });
		let iMvtoExtra = 0;
		let iMvtoFatur = 0;
		for (const prop of proprietarios) {
			const socio = int(prop.LIG_CODIGO_SOCIO);
			const quotaProp = num(prop.QUOTA_SOCIO);
			if (quotaProp === 0) {
				if (txt(prop.TIPOADM) === 'A') c.avisos.push(`Locação ${locacao}: verifique a quota do proprietário ${socio} para repasse no contrato de administração (quota zero, proprietário não faturado).`);
				continue;
			}
			let taxa = 0;
			let taxaFatur = 0;
			let aluguel = 0;
			let extra = 0;
			let fatur = 0;
			let desconto = 0;
			let baseExtra = 0;
			let baseFatur = 0;
			let valorIR = 0;
			let percTaxa = 0;

			const taxas = await consultar(c.t, SQL_TAXA_PROP, { locacao, socio });
			for (const tp of taxas) {
				const socioTaxa = int(tp.LIG_CODIGO_SOCIO);
				const [b = {}] = variasParcelas
					? await consultar(c.t, BASE_CALCULO(true), { ordem, locacao, socio: socioTaxa, parcela: int(loc.PARCELA) })
					: await consultar(c.t, BASE_CALCULO(false), { ordem, locacao, socio: socioTaxa });
				st.iTipoRecebimento = int(b.LIG_TIPO_RECEBIMENTO);
				st.baseCalculoTipoRec = int(b.LIG_TIPO_RECEBIMENTO);
				st.iParcela = int(b.PARCELA);
				sMesAnoRefer = calc.mesAno(b.DATA_INICIAL_CALCULO);
				const aluguelCheio = num(b.TOTAL_ALUGUEL);
				const descontoCheio = num(b.TOTAL_DESCONTO);
				let baseExtraCheio = 0;
				let extraCheio = 0;
				let baseFaturCheio = 0;
				let faturCheio = 0;
				if (considerarExtras) {
					const extras = await consultar(c.t, SQL_EXTRAS(), { ordem, locacao, socio: socioTaxa });
					st.sDetalhesExtra = '';
					for (const ex of extras) {
						const total = num(ex.TOTAL_EXTRA);
						if (txt(ex.SOMA_BASE_IR) === 'S') baseExtraCheio += total;
						extraCheio += txt(ex.DEB_CRE) === 'C' ? total : -total;
						const valor = calc.ratear(total, quotaProp);
						const nome = txt(ex.N_NOME_SERVICO);
						st.sDetalhesExtra = st.sDetalhesExtra === '' ? ` EXTRA: ${nome} (${calc.fmt(valor)})` : `${st.sDetalhesExtra}, ${nome} (${calc.fmt(valor)})`;
					}
				}
				if (considerarFatur) {
					const faturs = await consultar(c.t, `Select E.VALOR_FATUR, E.SITUACAO, E.VALOR_CALCULADO, E.SOMA_BASE_IR, L.VALOR_MINIMO_FATUR, L.PERC_FATUR
						From locacao_faturloja E Join locacoes L on L.ID_LOCACAO = E.LIG_ID_LOCACAO
						Where E.LIG_ID_ORDEM = :ordem And E.LIG_ID_LOCACAO = :locacao And E.VALOR_CALCULADO > 0 And E.SITUACAO <> 'F'`, { ordem, locacao });
					for (const f of faturs) {
						const calculado = num(f.VALOR_CALCULADO);
						if (txt(f.SOMA_BASE_IR) === 'S') baseFaturCheio += calculado;
						sSomaBaseFatur = txt(f.SOMA_BASE_IR).charAt(0);
						faturCheio += calculado;
					}
				}
				const quota = num(tp.QUOTA_SOCIO);
				const perc = num(tp.PERC_TAXA_ADM);
				taxa += calc.ratearTaxa(calc.x87.sub(aluguelCheio, descontoCheio), quota, perc);
				aluguel += calc.ratear(aluguelCheio, quota);
				desconto += calc.ratear(descontoCheio, quota);
				extra += calc.ratear(extraCheio, quota);
				fatur += calc.ratear(faturCheio, quota);
				taxaFatur += calc.ratearTaxa(faturCheio, quota, perc);
				baseExtra += calc.ratear(baseExtraCheio, quota);
				baseFatur += calc.ratear(baseFaturCheio, quota);
				percTaxa = perc;
			}

			let hist = calc.cabecalhoHistorico({
				imoveis: await imoveisAgrupados(c, locacao), referencia: sMesAnoRefer, proprietario: txt(prop.N_NOME_PROPRIETARIO), cnpj: txt(prop.CNPJ),
				locatario: (await locatario(c, locacao)).nome,
			});
			hist += `ALU: ${calc.fmt(aluguel)} `;
			if (desconto > 0) hist += `DESC: ${calc.fmt(desconto)} `;
			if (taxa > 0) hist += `TAXA: ${calc.fmt(taxa)} `;
			if (considerarExtras && extra > 0) hist += st.sDetalhesExtra !== '' ? st.sDetalhesExtra : `EXTRA: ${calc.fmt(extra)} `;
			if (considerarFatur && fatur > 0) {
				hist += `FATUR: ${calc.fmt(fatur)} `;
				if (taxaFatur > 0) hist += `TX: ${calc.fmt(taxaFatur)} `;
			}

			let baseIR = aluguel - taxa - desconto;
			baseIR += baseExtra;
			if (sSomaBaseFatur === 'S') {
				baseIR += baseFatur;
				baseIR -= taxaFatur;
			}

			let codLoja = txt(prop.TIPOADM) === 'P' ? await idImovelLocacao(c, locacao, socio) : await idImovelContrato(c, locacao, socio);
			if (codLoja === 0) codLoja = await idImovelLocacao(c, locacao, socio);

			valorIR = 0;
			if (c.p.codIRRF > 0 && txt(prop.FIS_JUR) === 'F' && (await locatario(c, locacao)).fisJur === 'J' && baseIR > 0) {
				valorIR = calcularIR(c, baseIR);
				if (valorIR > 10) hist += `BASE IR: ${calc.fmt(baseIR)}  IR: ${calc.fmt(valorIR)} `;
				else valorIR = 0;
			}

			let liquido = aluguel + extra + fatur - valorIR - desconto;
			if (liquido !== 0 && (aluguel - desconto) === 0) liquido = 0;
			st.iTipoRecebimento = c.p.tipRecParcelas ? await tipoRecebimentoParcela(c, st.iParcela, locacao) : int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS);
			if (st.iTipoRecebimento === 0) st.iTipoRecebimento = st.baseCalculoTipoRec;

			const observacao = hist + sufixoOrdem(c);
			const vencimento = await vencimentoParcela(c, st.iParcela, locacao);
			const repassar = await repassarPorLoja(c, codLoja);
			const comum = {
				locacao, imovel: codLoja, parcela: st.iParcela, tipoRecebimento: st.iTipoRecebimento, base: baseIR, aluguel, desconto,
				observacao, vencimento, tipoImovel: 'B', proprietario: socio, decimo: 'N',
			};
			let id = await gravarMovimento(c, { ...comum, servico: c.p.codLocacao, valor: liquido, debCre: 'C', tipo: 'P', repassar, somaBase: 'S' });
			if (id > 0 && taxa > 0) {
				id = await gravarMovimento(c, {
					...comum, servico: c.p.codTaxaAdm, valor: taxa, debCre: 'D', tipo: 'X', repassar, somaBase: 'N', aliquota: 0, taxaTipo: 'P', controleTaxa: id, percTaxa,
				});
			}
			if (valorIR > 10) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codIRRF, valor: valorIR, debCre: 'D', tipo: 'IR', repassar: 'N', somaBase: 'S', aliquota: st.fAliquotaIR,
				});
				st.fTotValorIR += valorIR;
			}
			if (fatur > 0) {
				iMvtoFatur = await gravarMovimento(c, { ...comum, servico: c.p.codFaturLoja, valor: fatur, debCre: 'C', tipo: 'F', repassar, somaBase: sSomaBaseFatur });
				if (iMvtoFatur > 0) {
					if (taxaFatur > 0) {
						await gravarMovimento(c, {
							...comum, servico: c.p.codTaxaAdm, valor: taxaFatur, debCre: 'D', tipo: 'X', repassar, somaBase: 'N', aliquota: 0,
							taxaTipo: 'F', controleTaxa: iMvtoFatur, percTaxa,
						});
					}
					await executar(c.t, 'Update locacao_faturloja Set LIG_ID_MVTO_LOCA = :id Where LIG_ID_ORDEM = :ordem And LIG_ID_LOCACAO = :locacao',
						{ id: iMvtoFatur, ordem, locacao });
				}
			}
			if (considerarExtras) {
				const extras = await consultar(c.t, SQL_EXTRAS(), { ordem, locacao, socio });
				iMvtoExtra = 0;
				for (const ex of extras) {
					const valor = calc.ratear(num(ex.TOTAL_EXTRA), quotaProp);
					if (valor > 0) {
						iMvtoExtra = await gravarMovimento(c, {
							...comum, servico: int(ex.LIG_ID_SERVICO), valor, debCre: txt(ex.DEB_CRE), tipo: 'E', repassar: txt(ex.REPASSAR), somaBase: txt(ex.SOMA_BASE_IR),
						});
						if (iMvtoExtra > 0) {
							await executar(c.t, 'Update locacao_extras Set LIG_ID_MVTO_LOCA = :id Where LIG_ID_ORDEM = :ordem And LIG_ID_LOCACAO = :locacao',
								{ id: iMvtoExtra, ordem, locacao });
						}
					}
				}
			}
		}
		if (considerarFatur && iMvtoFatur > 0) {
			await executar(c.t, 'Update locacao_faturloja Set SITUACAO = :sit Where LIG_ID_ORDEM = :ordem And LIG_ID_LOCACAO = :locacao', { sit: c.sit, ordem, locacao });
		}
		if (considerarExtras && iMvtoExtra > 0) {
			await executar(c.t, 'Update locacao_extras Set SITUACAO = :sit Where LIG_ID_ORDEM = :ordem And LIG_ID_LOCACAO = :locacao', { sit: c.sit, ordem, locacao });
		}
	}
}

// ------------------------------------------------------------------ FaturarDecimo (13º)

async function faturarDecimo(c) {
	const { st } = c;
	const ordem = ordemId(c);
	let sMesAnoRefer = '';
	let baseIRDecimo = 0; // o desktop usa na taxa o valor da volta anterior (variável local reaproveitada)
	st.sDetalhesExtra = '';

	const locacoes = await consultar(c.t, `Select A.LIG_ID_LOCACAO, COUNT(*) AS CONTADOR, PARCELA From locacao_decimo A Where A.LIG_ID_ORDEM = :ordem
		And A.SITUACAO NOT IN ('F', 'C') Group by A.LIG_ID_LOCACAO`, { ordem });
	for (const loc of locacoes) {
		const locacao = int(loc.LIG_ID_LOCACAO);
		const proprietarios = await consultar(c.t, SQL_PROP_LOCA(), { locacao });
		for (const prop of proprietarios) {
			const socio = int(prop.LIG_CODIGO_SOCIO);
			let decimo = 0;
			let decimoCheio = 0;
			let taxaDecimo = 0;
			const taxas = await consultar(c.t, SQL_TAXA_PROP, { locacao, socio });
			for (const tp of taxas) {
				const [b = {}] = await consultar(c.t, SQL_BASE_DECIMO, { ordem, locacao, socio: int(tp.LIG_CODIGO_SOCIO) });
				st.iParcela = int(b.PARCELA);
				sMesAnoRefer = calc.mesAno(b.DATA_INICIAL_PERIODO);
				// 13º e taxa somados box a box: cada box com a sua quota e a sua % de taxa do 13º (fonte de 17/11/2026)
				decimoCheio += calc.roundTo2(num(b.TOTAL_DECIMO_QUOTA));
				decimo += calc.roundTo2(num(b.TOTAL_DECIMO_QUOTA));
				taxaDecimo += calc.roundTo2(num(b.TOTAL_TAXA_DECIMO));
			}

			let hist = `DOBRADO ${calc.cabecalhoHistorico({
				imoveis: await imoveisAgrupados(c, locacao), referencia: sMesAnoRefer, proprietario: txt(prop.N_NOME_PROPRIETARIO), cnpj: txt(prop.CNPJ),
				locatario: (await locatario(c, locacao)).nome,
			})}`;
			hist += `DOBRADO: ${calc.fmt(decimo)} `;
			if (taxaDecimo > 0) hist += `TAXA: ${calc.fmt(taxaDecimo)} `;

			const codLoja = await idImovelLocacao(c, locacao, socio);
			st.iTipoRecebimento = c.p.tipRecParcelas ? await tipoRecebimentoParcela(c, st.iParcela, locacao) : int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS);
			const vencimento = await vencimentoDecimo(c, st.iParcela, locacao);
			const repassar = await repassarPorLoja(c, codLoja);
			const comum = {
				locacao, imovel: codLoja, parcela: st.iParcela, tipoRecebimento: st.iTipoRecebimento, aluguel: decimoCheio, desconto: 0,
				vencimento, tipoImovel: 'B', proprietario: socio, decimo: 'S',
			};
			if (taxaDecimo > 0) {
				await gravarMovimento(c, {
					...comum, servico: c.p.codTaxaAdm, valor: taxaDecimo, base: baseIRDecimo, debCre: 'D', observacao: hist + sufixoOrdem(c), tipo: 'X', repassar, somaBase: 'N',
				});
			}

			// IR do 13º: base = base do aluguel do mesmo período + 13º − taxa; desconta o IR já retido no aluguel
			let baseAnterior = 0;
			let irAnterior = 0;
			const anteriores = await consultar(c.t, `Select VALOR, TIPO_LANCAMENTO, BASE_CALCULO_IR from mvto_locacoes Where EXERCICIO = :ano And COMPETENCIA = :mes
				And LIG_ID_LOCACAO = :locacao And LIG_ID_PROPRIETARIO = :socio And DECIMO = 'N'`, { ano: c.ano, mes: c.mes, locacao, socio });
			for (const a of anteriores) {
				const tipo = txt(a.TIPO_LANCAMENTO);
				if (tipo === 'P') baseAnterior += num(a.BASE_CALCULO_IR);
				else if (tipo === 'IR') irAnterior += num(a.VALOR);
			}
			baseIRDecimo = baseAnterior + decimo - taxaDecimo;
			let irDecimo = 0;
			if (c.p.codIRRF > 0 && txt(prop.FIS_JUR) === 'F' && (await locatario(c, locacao)).fisJur === 'J' && baseIRDecimo > 0) {
				irDecimo = calcularIR(c, baseIRDecimo);
				if (irDecimo > 0) irDecimo -= irAnterior;
				if (irDecimo > 10) {
					hist += `BASE IR: ${calc.fmt(baseIRDecimo)}  IR: ${calc.fmt(irDecimo)} `;
					await gravarMovimento(c, {
						...comum, servico: c.p.codIRRF, valor: irDecimo, base: baseIRDecimo, debCre: 'D', observacao: hist + sufixoOrdem(c), tipo: 'IR', repassar: 'N',
						somaBase: 'S', aliquota: st.fAliquotaIR,
					});
					st.fTotValorIR += irDecimo;
				} else irDecimo = 0;
			}
			await gravarMovimento(c, {
				...comum, servico: c.p.codLocacao, valor: decimo - irDecimo, base: baseIRDecimo, debCre: 'C', observacao: hist + sufixoOrdem(c), tipo: 'P', repassar, somaBase: 'S',
			});
		}
	}
}

// ------------------------------------------------------------------ FaturarFaturLoja (faturamento de loja)

async function faturarFaturLoja(c) {
	const { st } = c;
	const ordem = ordemId(c);
	const considerarExtras = c.o.CONSIDERAR_EXTRAS === 'S';
	// Variáveis locais do desktop que não são zeradas a cada registro
	let extraCheio = 0;
	let baseExtraCheio = 0;
	let baseIR = 0;
	let valorIR = 0;
	st.sDetalhesExtra = '';
	st.iTipoRecebimento = int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS);

	const faturs = await consultar(c.t, `Select E.ID_CONTROLE, E.LIG_ID_LOCACAO, E.LIG_ID_IMOVEL, E.TIPO_IMOVEL, E.LIG_ID_ORDEM, E.VALOR_FATUR, E.SITUACAO,
			E.REPASSAR, E.CALCULAR_DOBRADO, E.SOMA_BASE_IR, E.VALOR_CALCULADO, LM.VALOR_LOCACAO, L.LIG_ID_LOCATARIO, L.LIG_ID_FILIAL, C.FIS_JUR,
			C.NOME as N_NOME_LOCATARIO, If(E.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) As N_NOME_IMOVEL
		From locacao_faturloja E
		Join locacoes L on L.ID_LOCACAO = E.LIG_ID_LOCACAO
		Join locacao_imoveis LM on LM.LIG_ID_LOCACAO = E.LIG_ID_LOCACAO And LM.LIG_ID_IMOVEL = E.LIG_ID_IMOVEL And LM.TIPO_IMOVEL = E.TIPO_IMOVEL
		Left Join ${PUB()}.cad_clie C on C.CODIGO = L.LIG_ID_LOCATARIO
		Left Join boxes BO on BO.ID_BOX = E.LIG_ID_IMOVEL AND E.TIPO_IMOVEL = 'B'
		Left Join box_subbox SU on SU.ID_SUBBOX = E.LIG_ID_IMOVEL AND E.TIPO_IMOVEL = 'S'
		Where E.LIG_ID_ORDEM = :ordem And E.SITUACAO NOT IN ('F', 'C') And E.VALOR_CALCULADO > 0 And L.DATA_APROVACAO <> 0 And E.LIG_ID_MVTO_LOCA = 0`, { ordem });

	for (const f of faturs) {
		const calculado = num(f.VALOR_CALCULADO);
		const repassarItem = txt(f.REPASSAR);
		const sqlRepasse = REPASSE_FATURLOJA(f.LIG_ID_IMOVEL, repassarItem);
		st.repasse = { tipo: 'fatur', sql: sqlRepasse };
		const repasses = await consultar(c.t, sqlRepasse);
		st.ultimoRepasse = repasses;
		const vencimento = c.o.DATA_VENCIMENTO_EXTRAS;
		for (const rep of repasses) {
			const quota = num(rep.QUOTA);
			const proprietario = int(rep.LIG_ID_PROPRIETARIO);
			let valorRateado = 0;
			let aluguelRateado = 0;
			let extraRateado = 0;
			let taxaFatur = 0;
			if (considerarExtras) {
				const extras = await consultar(c.t, SQL_EXTRAS(), { ordem, locacao: int(f.LIG_ID_LOCACAO), socio: proprietario });
				st.sDetalhesExtra = '';
				baseExtraCheio = 0;
				let ultimoNome = '';
				for (const ex of extras) {
					const total = num(ex.TOTAL_EXTRA);
					extraCheio += txt(ex.DEB_CRE) === 'C' ? total : -total;
					if (txt(ex.SOMA_BASE_IR) === 'S') baseExtraCheio += total;
					ultimoNome = txt(ex.N_NOME_SERVICO);
				}
				extraRateado = calc.ratear(extraCheio, quota);
				if (extraRateado !== 0) {
					st.sDetalhesExtra = ` EXTRA: ${ultimoNome} (${calc.fmt(Math.abs(extraRateado))})`;
					baseExtraCheio = calc.ratear(baseExtraCheio, quota);
				}
			}
			if (quota === 100) {
				valorRateado = calc.roundTo2(calculado);
				aluguelRateado = calc.roundTo2(num(f.VALOR_LOCACAO));
			} else if (quota > 0) {
				// O desktop chama RoundTo sem usar o resultado: o valor segue sem arredondar
				valorRateado = (calculado * quota) / 100;
				aluguelRateado = (num(f.VALOR_LOCACAO) * quota) / 100;
			}
			let iMvtoFatur = 0;
			if (valorRateado > 0) {
				let hist = `${txt(f.N_NOME_IMOVEL)} REF: ${c.mes}/${calc.pad(c.ano, 3)} `;
				if (repassarItem === 'S') hist += `PROP: ${txt(rep.N_NOME_PROPRIETARIO)} ${txt(rep.CNPJ)} `;
				else {
					const emp = await empresa(c, f.LIG_ID_FILIAL);
					hist += `PROP: ${emp.razao} ${emp.cnpj} `;
				}
				hist += `LOC: ${txt(f.N_NOME_LOCATARIO)} `;
				hist += `FATUR.LOJA: ${calc.fmt(valorRateado)}`;
				if (txt(f.CALCULAR_DOBRADO) === 'S') hist += '* ';
				taxaFatur = calc.roundTo2(calc.x87.div(calc.x87.mul(valorRateado, num(rep.PERC_TAXA_ADM)), 100));
				if (taxaFatur > 0) hist += ` TX: ${calc.fmt(taxaFatur)} `;
				if (st.sDetalhesExtra !== '') hist += st.sDetalhesExtra;
				st.sHistorico = hist;
				baseIR = valorRateado - taxaFatur + baseExtraCheio;
				valorIR = 0;
				if (txt(rep.FIS_JUR) === 'F' && txt(f.FIS_JUR) === 'J' && baseIR > 0) {
					valorIR = calcularIR(c, baseIR);
					if (valorIR > 10) {
						if (repassarItem === 'S') {
							st.sHistorico += `BASE IR: ${calc.fmt(baseIR)}  IR: ${calc.fmt(valorIR)} `;
						} else {
							// Sem repasse: a empresa assume o IR (lançamento de valor zero com o original guardado)
							const id = await gravarIREmpresaAssume(c, {
								locacao: f.LIG_ID_LOCACAO, imovel: f.LIG_ID_IMOVEL, servico: c.p.codIRRF, tipoRecebimento: st.iTipoRecebimento, base: baseIR,
								aluguel: aluguelRateado, observacao: st.sHistorico + sufixoOrdem(c), vencimento, tipoImovel: txt(f.TIPO_IMOVEL), repassar: repassarItem,
								proprietario, aliquota: st.fAliquotaIR, original: valorIR,
							});
							if (id > 0) {
								valorIR = 0;
								baseIR = 0;
							}
						}
					} else valorIR = 0;
				}
				const liquido = c.o.CONSIDERAR_FATURLOJA === 'S' && c.o.CONSIDERAR_PARCELAS === 'N' ? valorRateado : valorRateado + extraRateado - valorIR;
				if (valorIR < 10) baseIR = liquido;
				const comum = {
					locacao: f.LIG_ID_LOCACAO, imovel: f.LIG_ID_IMOVEL, parcela: 0, tipoRecebimento: st.iTipoRecebimento, aluguel: aluguelRateado, desconto: 0,
					observacao: st.sHistorico + sufixoOrdem(c), vencimento, tipoImovel: txt(f.TIPO_IMOVEL), repassar: repassarItem, proprietario, decimo: 'N',
				};
				iMvtoFatur = await gravarMovimento(c, { ...comum, servico: c.p.codFaturLoja, valor: liquido, base: baseIR, debCre: 'C', tipo: 'FT', somaBase: txt(f.SOMA_BASE_IR) });
				if (iMvtoFatur > 0 && taxaFatur > 0) {
					await gravarMovimento(c, {
						...comum, servico: c.p.codTaxaAdm, valor: taxaFatur, base: 0, debCre: 'D', tipo: 'X', somaBase: 'N', aliquota: 0, taxaTipo: 'F',
						controleTaxa: iMvtoFatur, percTaxa: num(rep.PERC_TAXA_ADM),
					});
				}
			}
			// Situação alterada mesmo com valor zero
			await executar(c.t, 'Update locacao_faturloja Set SITUACAO = :sit, LIG_ID_MVTO_LOCA = :mvto Where ID_CONTROLE = :id',
				{ sit: c.sit, mvto: iMvtoFatur, id: int(f.ID_CONTROLE) });

			if (considerarExtras) {
				const extras = await consultar(c.t, SQL_EXTRAS(), { ordem, locacao: int(f.LIG_ID_LOCACAO), socio: proprietario });
				st.sDetalhesExtra = '';
				baseExtraCheio = 0;
				for (const ex of extras) {
					const valor = calc.ratear(num(ex.TOTAL_EXTRA), quota);
					const id = await gravarMovimento(c, {
						locacao: f.LIG_ID_LOCACAO, imovel: f.LIG_ID_IMOVEL, servico: int(ex.LIG_ID_SERVICO), parcela: 0, tipoRecebimento: st.iTipoRecebimento,
						valor, base: 0, aluguel: aluguelRateado, desconto: 0, debCre: txt(ex.DEB_CRE), observacao: st.sHistorico + sufixoOrdem(c), vencimento,
						tipo: 'E', tipoImovel: txt(f.TIPO_IMOVEL), repassar: repassarItem, proprietario, decimo: 'N', somaBase: txt(ex.SOMA_BASE_IR),
					});
					if (id > 0) {
						await executar(c.t, 'Update locacao_extras Set LIG_ID_MVTO_LOCA = :id Where LIG_ID_ORDEM = :ordem And LIG_ID_LOCACAO = :locacao',
							{ id, ordem, locacao: int(ex.LIG_ID_LOCACAO) });
					}
				}
			}
			if (c.p.codIRRF > 0 && valorIR > 10) {
				await gravarMovimento(c, {
					locacao: f.LIG_ID_LOCACAO, imovel: f.LIG_ID_IMOVEL, servico: c.p.codIRRF, parcela: 0, tipoRecebimento: st.iTipoRecebimento, valor: valorIR,
					base: baseIR, aluguel: aluguelRateado, desconto: 0, debCre: 'D', observacao: st.sHistorico + sufixoOrdem(c), vencimento, tipo: 'IR',
					tipoImovel: txt(f.TIPO_IMOVEL), repassar: repassarItem, proprietario, decimo: 'N', somaBase: 'S', aliquota: st.fAliquotaIR,
				});
			}
		}
	}
}

// ------------------------------------------------------------------ FaturarExtras (extras faturados à parte)

async function faturarExtras(c) {
	const { st } = c;
	const ordem = ordemId(c);
	st.sDetalhesExtra = '';
	// sScriptSqlRepasse := sqlRepasse.SQL.Text: o texto que o sqlRepasse tem ao começar (pode ter vindo do faturamento de loja)
	let script = st.repasse;
	const extras = await consultar(c.t, `Select E.ID_CONTROLE, E.LIG_ID_LOCACAO, E.LIG_ID_SERVICO, E.LIG_ID_IMOVEL, E.TIPO_IMOVEL, E.VALOR_EXTRA, E.SITUACAO,
			E.REPASSAR, E.DEB_CRE, E.SOMA_BASE_IR, LM.VALOR_LOCACAO, S.APLICACAO, BO.LIG_ID_TIPOADMIN, L.LIG_ID_LOCATARIO, L.LIG_ID_FILIAL,
			If(E.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) As N_NOME_IMOVEL
		From locacao_extras E
		Join locacoes L on L.ID_LOCACAO = E.LIG_ID_LOCACAO
		Join locacao_imoveis LM on LM.LIG_ID_LOCACAO = E.LIG_ID_LOCACAO And LM.LIG_ID_IMOVEL = E.LIG_ID_IMOVEL And LM.TIPO_IMOVEL = E.TIPO_IMOVEL
		Left Join ${PUB()}.cad_serv S on S.CODIGO = E.LIG_ID_SERVICO
		Left Join ${PUB()}.cad_clie C on C.CODIGO = L.LIG_ID_LOCATARIO
		Left Join boxes BO on BO.ID_BOX = E.LIG_ID_IMOVEL AND E.TIPO_IMOVEL = 'B'
		Left Join box_subbox SU on SU.ID_SUBBOX = E.LIG_ID_IMOVEL AND E.TIPO_IMOVEL = 'S'
		Where E.LIG_ID_ORDEM = :ordem And E.SITUACAO NOT IN ('F', 'C') And L.DATA_APROVACAO <> 0 And E.LIG_ID_MVTO_LOCA = 0`, { ordem });

	for (const e of extras) {
		const imovel = int(e.LIG_ID_IMOVEL);
		const tipoAdmin = int(e.LIG_ID_TIPOADMIN);
		if (tipoAdmin === 2) {
			script = { tipo: 'administrada', sql: null };
			st.ultimoRepasse = await consultar(c.t, REPASSE_ADMINISTRADA(), { BOX: imovel });
		} else if (tipoAdmin === 1) {
			// Loja própria: sScriptSqlRepasse + UNION ALL + "sem repasse"; o parâmetro preenchido é o primeiro do texto
			if (script.tipo === 'administrada') {
				st.ultimoRepasse = await consultar(c.t, `${REPASSE_ADMINISTRADA()} UNION ALL ${REPASSE_SEM().replace(':ID_IMOVEL', 'NULL')}`, { BOX: imovel });
			} else if (script.tipo === 'fatur') {
				st.ultimoRepasse = await consultar(c.t, `${script.sql} UNION ALL ${REPASSE_SEM()}`, { ID_IMOVEL: imovel });
			} else {
				st.ultimoRepasse = await consultar(c.t, `${REPASSE_DFM()} UNION ALL ${REPASSE_SEM()}`, { ID_IMOVEL: imovel });
			}
		}
		// Outro tipo de administração: o desktop não reabre o sqlRepasse e percorre o resultado anterior
		for (const rep of st.ultimoRepasse) {
			const quota = num(rep.QUOTA);
			let valorRateado = 0;
			let aluguelRateado = 0;
			if (quota === 100) {
				valorRateado = calc.roundTo2(num(e.VALOR_EXTRA));
				aluguelRateado = calc.roundTo2(num(e.VALOR_LOCACAO));
			} else if (quota > 0) {
				valorRateado = (num(e.VALOR_EXTRA) * quota) / 100;
				aluguelRateado = (num(e.VALOR_LOCACAO) * quota) / 100;
			}
			if (valorRateado > 0) {
				let hist = `${txt(e.N_NOME_IMOVEL)} REF: ${c.mes}/${calc.pad(c.ano, 3)} `;
				if (txt(e.REPASSAR) === 'S') hist += `PROP: ${txt(rep.N_NOME_PROPRIETARIO)} ${txt(rep.CNPJ)} `;
				else {
					const emp = await empresa(c, e.LIG_ID_FILIAL);
					hist += `PROP: ${emp.razao} ${emp.cnpj} `;
				}
				hist += `EXTRA: ${txt(e.APLICACAO).trim()} ${calc.fmt(valorRateado)} `;
				st.sHistorico = hist;
				st.iTipoRecebimento = int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS);
				const id = await gravarMovimento(c, {
					locacao: e.LIG_ID_LOCACAO, imovel, servico: int(e.LIG_ID_SERVICO), parcela: 0, tipoRecebimento: st.iTipoRecebimento, valor: valorRateado,
					base: 0, aluguel: aluguelRateado, desconto: 0, debCre: txt(e.DEB_CRE), observacao: hist + sufixoOrdem(c), vencimento: c.o.DATA_VENCIMENTO_EXTRAS,
					tipo: 'EX', tipoImovel: txt(e.TIPO_IMOVEL), repassar: txt(e.REPASSAR), proprietario: int(rep.LIG_ID_PROPRIETARIO), decimo: 'N',
					somaBase: txt(e.SOMA_BASE_IR),
				});
				if (id > 0) {
					await executar(c.t, 'Update locacao_extras Set SITUACAO = :sit, LIG_ID_MVTO_LOCA = :id Where ID_CONTROLE = :controle',
						{ sit: c.sit, id, controle: int(e.ID_CONTROLE) });
				}
			}
		}
	}
	// sqlRepasse.sql.Text := sScriptSqlRepasse
	st.repasse = script;
}

// ------------------------------------------------------------------ títulos (definitivo)

/** Valor dos extras (E) do proprietário na locação somado ao título do faturamento de loja: só a primeira linha (D antes de C). */
async function ajusteExtrasFatur(c, locacao, proprietario) {
	const [l] = await consultar(c.t, `Select M.DEB_CRE, Sum(M.VALOR) as VALOR From mvto_locacoes M Where M.LIG_ID_ORDEM = :ordem And M.TIPO_LANCAMENTO IN ('E')
		And M.LIG_ID_LOCACAO = :locacao And M.LIG_ID_PROPRIETARIO = :proprietario Group by M.DEB_CRE Order BY M.LIG_ID_LOCACAO`,
	{ ordem: ordemId(c), locacao: int(locacao), proprietario: int(proprietario) });
	if (!l) return 0;
	return txt(l.DEB_CRE) === 'C' ? num(l.VALOR) : -num(l.VALOR);
}

async function controleParcela(c, decimo, mvto) {
	const tabela = decimo === 'S' ? 'locacao_decimo' : 'locacao_parcelas';
	const [l] = await consultar(c.t, `Select ID_CONTROLE from ${tabela} Where LIG_ID_MVTO_LOCA = :mvto`, { mvto: int(mvto) });
	return l ? int(l.ID_CONTROLE) : 0;
}

const competenciaTitulo = (c) => `${calc.pad(c.mes, 2)}/${calc.pad(c.ano, 4)}`;

/** GerarRecebExtras: parcela com desconto de 100% (valor zero): título só dos extras/fatur. loja (E/F) do proprietário. */
async function gerarRecebExtras(c, locacao, proprietario) {
	const [m] = await consultar(c.t, `Select M.ID_CONTROLE, M.LIG_ID_PROPRIETARIO, M.LIG_TIPO_RECEBIMENTO, M.LIG_ID_LOCACAO, M.LIG_ID_SERVICO, M.LIG_ID_IMOVEL,
			Sum(M.VALOR) as VALOR, M.DECIMO, ${DATA('M.VENCIMENTO')} AS VENCIMENTO, M.OBSERVACAO, M.IMOVEIS_AGRUPADOS, M.PARCELA, M.TIPO_LANCAMENTO,
			BO.NUMERO As N_NOME_IMOVEL
		From mvto_locacoes M
		left join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
		left join box_tipoadmin A on A.ID_TIPO = BO.LIG_ID_TIPOADMIN
		Where M.LIG_ID_ORDEM = :ordem And A.ALU_GERAR_CT_RECEB = 'S' And M.TIPO_LANCAMENTO IN ('E', 'F') And M.LIG_ID_LOCACAO = :locacao
			And M.LIG_ID_PROPRIETARIO = :proprietario Order BY M.LIG_ID_LOCACAO`, { ordem: ordemId(c), locacao: int(locacao), proprietario: int(proprietario) });
	if (!m || num(m.VALOR) === 0) return;
	await controleParcela(c, txt(m.DECIMO), m.ID_CONTROLE); // o desktop lê e depois zera
	const documento = `${calc.imovelDocumento(txt(m.IMOVEIS_AGRUPADOS))}/${calc.pad(m.LIG_ID_PROPRIETARIO, 3)}/${calc.pad(m.PARCELA, 2)}-${calc.pad(await ultimaParcela(c, m.LIG_ID_LOCACAO), 2)}`;
	const loc = await locatario(c, int(m.LIG_ID_LOCACAO));
	let vendedor = await vendedorCliente(c, loc.codigo);
	if (vendedor === 0) vendedor = c.usuario;
	c.st.iTipoRecebimento = int(m.LIG_TIPO_RECEBIMENTO) === 0 ? int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS) : int(m.LIG_TIPO_RECEBIMENTO);
	const titulo = await gravarTitulo(c, {
		filial: c.o.LIG_ID_FILIAL, cliente: loc.codigo, plano: await contaPersonalizada(c, m.LIG_ID_LOCACAO, m.LIG_ID_SERVICO, m.LIG_ID_PROPRIETARIO),
		tipoRecebimento: c.st.iTipoRecebimento, vendedor, parcela: int(m.PARCELA), documento: `${documento}e`, historico: txt(m.OBSERVACAO),
		competencia: competenciaTitulo(c), vencimento: m.VENCIMENTO, valor: num(m.VALOR),
	});
	if (titulo > 0) {
		await ligarTitulo(c, {
			locacao: m.LIG_ID_LOCACAO, imovel: m.LIG_ID_IMOVEL, proprietario: m.LIG_ID_PROPRIETARIO, titulo, mvto: m.ID_CONTROLE, decimo: txt(m.DECIMO), tipo: txt(m.TIPO_LANCAMENTO),
		});
	}
}

/** GerarContasReceber: um título por lançamento de parcela/13º (P) e de extra/fatur. loja com repasse (EX/FT). */
async function gerarContasReceber(c) {
	const ordem = ordemId(c);
	const parcelasEDecimo = c.o.CONSIDERAR_PARCELAS === 'S' && c.o.DECIMO_TERCEIRO === 'S';
	const movimentos = await consultar(c.t, `Select M.ID_CONTROLE, M.LIG_ID_LOCACAO, M.LIG_ID_SERVICO, M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, M.VALOR, M.DECIMO,
			M.DEB_CRE, M.BASE_CALCULO_IR, ${DATA('M.VENCIMENTO')} AS VENCIMENTO, M.OBSERVACAO, M.LIG_TIPO_RECEBIMENTO, M.IMOVEIS_AGRUPADOS, M.PARCELA,
			M.REPASSAR, M.TIPO_LANCAMENTO, M.LIG_ID_PROPRIETARIO, BO.NUMERO As N_NOME_IMOVEL, A.ALU_GERAR_CT_RECEB
		From mvto_locacoes M
		left join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
		left join box_tipoadmin A on A.ID_TIPO = BO.LIG_ID_TIPOADMIN
		Where M.LIG_ID_ORDEM = :ordem And A.ALU_GERAR_CT_RECEB = 'S' And M.TIPO_LANCAMENTO IN ('P', 'EX', 'FT') Order BY M.LIG_ID_LOCACAO`, { ordem });

	for (const m of movimentos) {
		const tipo = txt(m.TIPO_LANCAMENTO);
		const decimo = txt(m.DECIMO);
		const valor = num(m.VALOR);
		if (valor === 0 && tipo === 'P' && decimo === 'S') continue;
		if (valor === 0 && tipo === 'P') {
			await gerarRecebExtras(c, m.LIG_ID_LOCACAO, m.LIG_ID_PROPRIETARIO);
			continue;
		}
		const iControleParcela = await controleParcela(c, decimo, m.ID_CONTROLE);
		const nomeImovel = txt(m.N_NOME_IMOVEL);
		const ultima = () => ultimaParcela(c, m.LIG_ID_LOCACAO);
		let documento;
		let vencimento;
		let parcela;
		let controle = iControleParcela;
		if (tipo === 'P') {
			documento = calc.documentoParcela(txt(m.IMOVEIS_AGRUPADOS), m.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, m.PARCELA, await ultima());
			if (decimo === 'S') documento += '*';
			if (documento.length > 25) documento = calc.documentoParcela(nomeImovel, m.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, m.PARCELA, await ultima());
			vencimento = m.VENCIMENTO;
			parcela = int(m.PARCELA);
		} else {
			// Extra/fatur. loja sem repasse: título gerado em GerarContasReceberSemRepasse
			if (txt(m.REPASSAR) === 'N') continue;
			documento = calc.documentoExtra(tipo, nomeImovel, m.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, c.mes, c.ano);
			vencimento = c.o.DATA_VENCIMENTO_EXTRAS;
			parcela = 0;
			controle = 0;
		}
		const plano = await contaPersonalizada(c, m.LIG_ID_LOCACAO, m.LIG_ID_SERVICO, m.LIG_ID_PROPRIETARIO);
		let valorTitulo = tipo === 'FT' ? num(m.BASE_CALCULO_IR) : valor;
		const loc = await locatario(c, int(m.LIG_ID_LOCACAO));
		let vendedor = await vendedorCliente(c, loc.codigo);
		if (vendedor === 0) vendedor = c.usuario;
		if (tipo === 'FT') valorTitulo += await ajusteExtrasFatur(c, m.LIG_ID_LOCACAO, m.LIG_ID_PROPRIETARIO);
		// Imóvel de nome longo: documento com o número do imóvel do lançamento (fonte de 17/11/2026: antes da conferência de repetido)
		if (nomeImovel.length > 5) {
			documento = tipo === 'FT' || tipo === 'EX'
				? calc.documentoExtra(tipo, nomeImovel, m.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, c.mes, c.ano)
				: calc.documentoParcela(nomeImovel, m.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, m.PARCELA, await ultima());
		}
		// Documento repetido no contas a receber: acrescenta .1, .2...
		let repeticao = 0;
		for (;;) {
			const [existe] = await consultar(c.t, `Select CODIGO from ${FIN()}.ct_receb Where DOCUMENTO = :documento limit 1`, { documento: documento.trim() });
			if (!existe) break;
			repeticao++;
			documento = `${documento}.${repeticao}`;
		}
		c.st.iTipoRecebimento = int(m.LIG_TIPO_RECEBIMENTO) === 0 ? int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS) : int(m.LIG_TIPO_RECEBIMENTO);
		const titulo = await gravarTitulo(c, {
			filial: c.o.LIG_ID_FILIAL, cliente: loc.codigo, plano, tipoRecebimento: c.st.iTipoRecebimento, vendedor, parcela, documento,
			historico: txt(m.OBSERVACAO), competencia: competenciaTitulo(c), vencimento, valor: valorTitulo,
		});
		if (titulo > 0) {
			await ligarTitulo(c, {
				locacao: m.LIG_ID_LOCACAO, imovel: m.LIG_ID_IMOVEL, proprietario: m.LIG_ID_PROPRIETARIO, titulo, mvto: m.ID_CONTROLE, decimo, tipo, controle,
			});
			if (parcelasEDecimo) c.st.iContagemAgruparDecimo++;
			// Aluguel e faturamento de loja juntos: o lançamento F do proprietário também fica ligado ao título
			if (c.o.CONSIDERAR_PARCELAS === 'S' && c.o.CONSIDERAR_FATURLOJA === 'S' && c.o.DECIMO_TERCEIRO === 'N') {
				const [f] = await consultar(c.t, `Select M.ID_CONTROLE From mvto_locacoes M
					left join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
					left join box_tipoadmin A on A.ID_TIPO = BO.LIG_ID_TIPOADMIN
					Where M.LIG_ID_ORDEM = :ordem And A.ALU_GERAR_CT_RECEB = 'S' And M.TIPO_LANCAMENTO = 'F' AND M.LIG_ID_PROPRIETARIO = :proprietario
						AND M.LIG_ID_LOCACAO = :locacao Order BY M.LIG_ID_LOCACAO`, { ordem, proprietario: int(m.LIG_ID_PROPRIETARIO), locacao: int(m.LIG_ID_LOCACAO) });
				if (f) {
					await ligarTitulo(c, {
						locacao: m.LIG_ID_LOCACAO, imovel: m.LIG_ID_IMOVEL, proprietario: m.LIG_ID_PROPRIETARIO, titulo, mvto: f.ID_CONTROLE, decimo, tipo: 'F',
					});
				}
			}
		}
	}
}

/** GerarContasReceberSemRepasse: títulos dos extras (EX) e faturamentos de loja (FT) que não são repassados (em nome da empresa). */
async function gerarContasReceberSemRepasse(c) {
	const ordem = ordemId(c);
	const filial = int(c.o.LIG_ID_FILIAL);
	const grupos = await consultar(c.t, `Select COUNT(*) AS CONTADOR, SUM(M.VALOR) AS VALOR, M.LIG_ID_PROPRIETARIO, M.LIG_TIPO_RECEBIMENTO, M.DECIMO,
			M.LIG_ID_LOCACAO, M.LIG_ID_SERVICO, M.LIG_ID_IMOVEL, M.TIPO_LANCAMENTO, L.LIG_ID_LOCATARIO,
			If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) As N_NOME_IMOVEL
		From mvto_locacoes M
		left join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
		left join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
		left join box_tipoadmin A on A.ID_TIPO = If(M.TIPO_IMOVEL = 'B', BO.LIG_ID_TIPOADMIN, SU.LIG_ID_TIPOADMIN)
		Left Join locacoes L on L.ID_LOCACAO = M.LIG_ID_LOCACAO
		Where M.LIG_ID_ORDEM = :ordem And M.TIPO_LANCAMENTO IN ('EX', 'FT') And A.ALU_GERAR_CT_RECEB = 'S' And M.REPASSAR = 'N'
		Group BY M.LIG_ID_LOCACAO, M.TIPO_LANCAMENTO`, { ordem });
	const vencimento = c.o.DATA_VENCIMENTO_EXTRAS;
	for (const g of grupos) {
		const tipo = txt(g.TIPO_LANCAMENTO);
		if (int(g.CONTADOR) > 1) {
			let valorFinal = num(g.VALOR);
			const emp = await empresa(c, filial);
			let hist = `${await imoveisAgrupados(c, int(g.LIG_ID_LOCACAO))} REF: ${c.mes}/${calc.pad(c.ano, 3)} PROP: ${emp.razao} ${emp.cnpj} LOC: ${(await locatario(c, int(g.LIG_ID_LOCACAO))).nome} `;
			hist += tipo === 'EX' ? `EXTRA: ${calc.fmt(num(g.VALOR))} ` : `FAT.LOJA: ${calc.fmt(num(g.VALOR))} `;
			hist += sufixoOrdem(c);
			const documento = calc.documentoSemRepasse(tipo, txt(g.N_NOME_IMOVEL), g.LIG_ID_LOCACAO, c.mes, c.ano);
			c.st.iTipoRecebimento = int(g.LIG_TIPO_RECEBIMENTO) === 0 ? int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS) : int(g.LIG_TIPO_RECEBIMENTO);
			if (tipo === 'FT') valorFinal += await ajusteExtrasFatur(c, g.LIG_ID_LOCACAO, g.LIG_ID_PROPRIETARIO);
			if (valorFinal > 0) {
				const titulo = await gravarTitulo(c, {
					filial, cliente: g.LIG_ID_LOCATARIO, plano: c.o.LIG_ID_PLANO_FINANCEIRO, tipoRecebimento: c.st.iTipoRecebimento, vendedor: c.usuario, parcela: 0,
					documento, historico: hist, competencia: competenciaTitulo(c), vencimento, valor: valorFinal,
				});
				if (titulo > 0) {
					const ligados = await consultar(c.t, `Select ID_CONTROLE, LIG_ID_PROPRIETARIO from mvto_locacoes Where TIPO_LANCAMENTO = :tipo And REPASSAR = 'N'
						And LIG_ID_LOCACAO = :locacao And LIG_ID_SERVICO = :servico And LIG_ID_IMOVEL = :imovel And LIG_ID_ORDEM = :ordem`,
					{ tipo, locacao: int(g.LIG_ID_LOCACAO), servico: int(g.LIG_ID_SERVICO), imovel: int(g.LIG_ID_IMOVEL), ordem });
					for (const l of ligados) {
						await ligarTitulo(c, {
							locacao: g.LIG_ID_LOCACAO, imovel: g.LIG_ID_IMOVEL, proprietario: l.LIG_ID_PROPRIETARIO, titulo, mvto: l.ID_CONTROLE, decimo: txt(g.DECIMO), tipo,
						});
					}
				}
			}
		} else {
			const movimentos = await consultar(c.t, `Select M.ID_CONTROLE, M.LIG_ID_LOCACAO, M.LIG_ID_SERVICO, M.LIG_ID_IMOVEL, M.TIPO_IMOVEL, M.VALOR, M.DECIMO,
					M.LIG_TIPO_RECEBIMENTO, M.PARCELA, M.REPASSAR, M.OBSERVACAO, M.TIPO_LANCAMENTO, M.LIG_ID_PROPRIETARIO,
					If(M.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) As N_NOME_IMOVEL
				From mvto_locacoes M
				left join boxes BO on BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
				left join box_subbox SU on SU.ID_SUBBOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'S'
				Where M.LIG_ID_ORDEM = :ordem And M.LIG_ID_LOCACAO = :locacao And M.LIG_ID_SERVICO = :servico And M.TIPO_LANCAMENTO = :tipo And M.REPASSAR = 'N'
				Order BY M.LIG_ID_LOCACAO`, { ordem, locacao: int(g.LIG_ID_LOCACAO), servico: int(g.LIG_ID_SERVICO), tipo });
			for (const m of movimentos) {
				let valorFinal = num(m.VALOR);
				const tabela = tipo === 'FT' ? 'locacao_faturloja' : 'locacao_extras';
				const [item] = await consultar(c.t, `select ID_CONTROLE from ${tabela} where LIG_ID_ORDEM = :ordem and LIG_ID_IMOVEL = :imovel and LIG_ID_LOCACAO = :locacao`,
					{ ordem, imovel: int(m.LIG_ID_IMOVEL), locacao: int(m.LIG_ID_LOCACAO) });
				const iControleParcela = item ? int(item.ID_CONTROLE) : 0;
				const plano = await contaPersonalizada(c, m.LIG_ID_LOCACAO, m.LIG_ID_SERVICO, m.LIG_ID_PROPRIETARIO);
				const documento = `${calc.documentoExtra(tipo, txt(m.N_NOME_IMOVEL), m.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, c.mes, c.ano)}*`;
				c.st.iTipoRecebimento = int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS);
				if (tipo === 'FT') valorFinal += await ajusteExtrasFatur(c, m.LIG_ID_LOCACAO, m.LIG_ID_PROPRIETARIO);
				if (valorFinal > 0) {
					let vendedor = await vendedorCliente(c, g.LIG_ID_LOCATARIO);
					c.st.iTipoRecebimento = int(m.LIG_TIPO_RECEBIMENTO) === 0 ? int(c.o.LIG_TIPO_RECEBIMENTO_EXTRAS) : int(g.LIG_TIPO_RECEBIMENTO);
					if (vendedor === 0) vendedor = c.usuario;
					const titulo = await gravarTitulo(c, {
						filial, cliente: g.LIG_ID_LOCATARIO, plano, tipoRecebimento: c.st.iTipoRecebimento, vendedor, parcela: 0, documento,
						historico: txt(m.OBSERVACAO), competencia: competenciaTitulo(c), vencimento, valor: valorFinal,
					});
					if (titulo > 0) {
						await ligarTitulo(c, {
							locacao: m.LIG_ID_LOCACAO, imovel: m.LIG_ID_IMOVEL, proprietario: m.LIG_ID_PROPRIETARIO, titulo, mvto: m.ID_CONTROLE, decimo: txt(m.DECIMO),
							tipo: txt(m.TIPO_LANCAMENTO), controle: iControleParcela,
						});
					}
				}
			}
		}
	}
}

/** AtualizarLocacaoParcelas: liga as parcelas/13º ao lançamento P (o último de cada locação vale para todas as linhas dela). */
async function atualizarLocacaoParcelas(c) {
	const ordem = ordemId(c);
	const movimentos = await consultar(c.t, `Select ID_CONTROLE, LIG_ID_LOCACAO, DECIMO from mvto_locacoes Where lig_id_ordem = :ordem And tipo_lancamento = 'P'
		Order by id_controle`, { ordem });
	for (const m of movimentos) {
		const tabela = txt(m.DECIMO) === 'S' ? 'locacao_decimo' : 'locacao_parcelas';
		await executar(c.t, `Update ${tabela} Set SITUACAO = :sit, LIG_ID_MVTO_LOCA = :id Where LIG_ID_LOCACAO = :locacao And LIG_ID_ORDEM = :ordem`,
			{ sit: c.sit, id: int(m.ID_CONTROLE), locacao: int(m.LIG_ID_LOCACAO), ordem });
	}
}

/** GerarAgrupamentoDuplicatas: um título agrupador (aluguel + 13º) por proprietário e locação com mais de um título. */
async function gerarAgrupamento(c) {
	const ordem = ordemId(c);
	const filial = int(c.o.LIG_ID_FILIAL);
	const nomeTrava = `${bancoEmpresa.prefixo()}_saxweb_agrupamento_ct_receb`;
	const [trava] = await consultar(c.t, 'SELECT GET_LOCK(:nome, 30) AS ok', { nome: nomeTrava });
	if (Number(trava && trava.ok) !== 1) throw new ErroOrdem('em_uso', 'Outro agrupamento de títulos está sendo gravado agora. Tente faturar de novo em instantes.');
	let agrupados = 0;
	try {
		const grupos = await consultar(c.t, `Select a.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, count(*) As CONTADOR from locacao_ct_receb a
			left join mvto_locacoes m on m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA Where a.lig_id_ordem_locacao = :ordem And m.valor <> 0
			Group by a.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO`, { ordem });
		for (const g of grupos) {
			if (int(g.CONTADOR) === 1) continue;
			const [r] = await consultar(c.t, `SELECT GREATEST(IFNULL(MAX(AGRUP_DESTINO), 0), IFNULL(MAX(AGRUP_ORIGEM), 0)) + 1 AS grupo FROM ${FIN()}.ct_receb`);
			const grupo = int(r && r.grupo) || 1;
			const titulos = await consultar(c.t, `Select a.LIG_ID_PROPRIETARIO, m.LIG_ID_LOCACAO, m.DECIMO, a.LIG_CODIGO_CT_RECEB, r.DOCUMENTO, r.VALOR, r.CLIENTE,
					r.PARCELA, r.HISTORICO, r.VENDEDOR, r.TIPO_RECEBIMENTO, r.CENTRO_CUSTO as ID_PLANO, r.SERIE, r.COMPETENCIA, r.DEPART as ID_CCUSTO,
					${DATA('r.VENCIMENTO')} AS VENCIMENTO
				from locacao_ct_receb a
				left join mvto_locacoes m on m.ID_CONTROLE = a.LIG_ID_MVTO_LOCA
				left join ${FIN()}.ct_receb r on r.CODIGO = a.LIG_CODIGO_CT_RECEB
				Where a.LIG_ID_ORDEM_LOCACAO = :ordem and a.LIG_ID_PROPRIETARIO = :proprietario and m.LIG_ID_LOCACAO = :locacao order by m.DECIMO desc`,
			{ ordem, proprietario: int(g.LIG_ID_PROPRIETARIO), locacao: int(g.LIG_ID_LOCACAO) });
			const dados = { cliente: 0, parcela: 0, vendedor: 0, tipo: 0, plano: 0, competencia: '', vencimento: null, documento: '' };
			let historico = '';
			let soma = 0;
			for (const tt of titulos) {
				if (txt(tt.DECIMO) === 'N') {
					Object.assign(dados, {
						cliente: int(tt.CLIENTE), parcela: int(tt.PARCELA), vendedor: int(tt.VENDEDOR), tipo: int(tt.TIPO_RECEBIMENTO), plano: int(tt.ID_PLANO),
						competencia: txt(tt.COMPETENCIA), vencimento: tt.VENCIMENTO, documento: `${txt(tt.DOCUMENTO)}ag`,
					});
				}
				historico = historico === '' ? txt(tt.HISTORICO) : `${historico}, ${txt(tt.HISTORICO)}-Agrupamento`;
				soma += num(tt.VALOR);
			}
			const codigo = await gravarTitulo(c, {
				filial, cliente: dados.cliente, plano: dados.plano, tipoRecebimento: dados.tipo, vendedor: dados.vendedor, parcela: dados.parcela,
				documento: dados.documento, historico, competencia: dados.competencia, vencimento: dados.vencimento, valor: soma, agrupOrigem: grupo, agrupDestino: 0,
			});
			if (codigo !== 0) {
				agrupados++;
				for (const tt of titulos) {
					await executar(c.t, `Update ${FIN()}.ct_receb Set AGRUP_DESTINO = :grupo, DESCONTO = 0 Where CODIGO = :codigo`, { grupo, codigo: int(tt.LIG_CODIGO_CT_RECEB) });
					c.logs.push(['5', `RECEBIMENTO - Documento: ${txt(tt.DOCUMENTO)}; Cliente: ${dados.cliente}; Valor: ${calc.fmt(num(tt.VALOR))}(Utilizado(s) na geração dos Rec. Doc.: ${codigo})`]);
				}
			}
		}
	} finally {
		await consultar(c.t, 'SELECT RELEASE_LOCK(:nome) AS ok', { nome: nomeTrava }).catch(() => {});
	}
	return agrupados;
}

// ------------------------------------------------------------------ conferência (só a base de teste)

/** Apaga o que o faturamento anterior da ordem gerou no contas a receber (títulos ligados e agrupadores), para refazer. */
async function apagarTitulosDaOrdem(t, ordem) {
	const ligados = await consultar(t, 'Select DISTINCT LIG_CODIGO_CT_RECEB AS codigo from locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :ordem AND LIG_CODIGO_CT_RECEB > 0', { ordem });
	const codigos = ligados.map((l) => int(l.codigo));
	if (codigos.length) {
		const grupos = await consultar(t, `Select DISTINCT AGRUP_DESTINO AS grupo from ${FIN()}.ct_receb Where CODIGO IN (:codigos) AND AGRUP_DESTINO > 0`, { codigos });
		if (grupos.length) await executar(t, `Delete from ${FIN()}.ct_receb Where AGRUP_ORIGEM IN (:grupos)`, { grupos: grupos.map((g) => int(g.grupo)) });
		await executar(t, `Delete from ${FIN()}.ct_receb Where CODIGO IN (:codigos)`, { codigos });
	}
	await executar(t, 'Delete from locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :ordem', { ordem });
}

// ------------------------------------------------------------------ faturar

async function parametrosDaFilial(t, filial) {
	const [p] = await consultar(t, `Select IMOBILIARIA_COD_LOCACAO, IMOBILIARIA_COD_FATURLOJA, IMOBILIARIA_COD_IRRF, IMOBILIARIA_COD_TAXAADM, CONSIDERAR_TIPRECE_PARCELAS
		From contabil_param_imobiliaria Where LIG_ID_FILIAL = :filial`, { filial: int(filial) });
	return {
		codLocacao: int(p && p.IMOBILIARIA_COD_LOCACAO), codFaturLoja: int(p && p.IMOBILIARIA_COD_FATURLOJA), codIRRF: int(p && p.IMOBILIARIA_COD_IRRF),
		codTaxaAdm: int(p && p.IMOBILIARIA_COD_TAXAADM), tipRecParcelas: !!p && txt(p.CONSIDERAR_TIPRECE_PARCELAS) === 'S',
	};
}

async function totais(t, ordem) {
	const [m] = await consultar(t, `Select COUNT(*) AS qtd, IFNULL(SUM(IF(TIPO_LANCAMENTO IN ('P', 'EX', 'FT'), VALOR, 0)), 0) AS total,
		IFNULL(SUM(IF(TIPO_LANCAMENTO = 'IR', VALOR, 0)), 0) AS ir From mvto_locacoes Where LIG_ID_ORDEM = :ordem`, { ordem });
	return { qtd: int(m.qtd), total: calc.dec2(num(m.total)), ir_total: calc.dec2(num(m.ir)) };
}

/**
 * Fatura a ordem (prévia ou definitivo). opcoes: { definitivo, filtroFilial (trecho de filiais.condicao sobre "O"), transaction (usa a de quem
 * chama, sem commit), conferencia (só o script de conferência: refaz uma ordem já faturada, apagando antes os títulos dela) }.
 * Devolve { codigo, antes, depois, message, situacao, movimento, titulos, avisos, logs }.
 */
/*
 * Trava (18/11/2026): o cálculo, como o do desktop, soma o aluguel de todos os imóveis do proprietário na locação e aplica
 * uma cota só (sqlTaxaProp agrupa por proprietário). Se o mesmo proprietário tiver cotas diferentes entre imóveis da mesma
 * locação (cadastro dos proprietários do imóvel ou repasse do contrato de administração, incluindo a % da taxa), o rateio
 * sairia errado; nesse caso o faturamento é recusado com a lista para corrigir. Na base de teste não há nenhum caso.
 */
async function cotasDiferentes(t, codigo) {
	const locacoes = `Select LIG_ID_LOCACAO From locacao_parcelas Where LIG_ID_ORDEM = :codigo
		Union Select LIG_ID_LOCACAO From locacao_decimo Where LIG_ID_ORDEM = :codigo
		Union Select LIG_ID_LOCACAO From locacao_extras Where LIG_ID_ORDEM = :codigo
		Union Select LIG_ID_LOCACAO From locacao_faturloja Where LIG_ID_ORDEM = :codigo`;
	const linhas = await consultar(t, `Select A.LIG_ID_LOCACAO AS LOCACAO, B.LIG_CODIGO_SOCIO AS PROPRIETARIO, 'imóvel' AS ORIGEM
			From locacao_imoveis A Join box_socios B On B.LIG_ID_BOX = A.LIG_ID_IMOVEL
			Where A.LIG_ID_LOCACAO In (${locacoes})
			Group By A.LIG_ID_LOCACAO, B.LIG_CODIGO_SOCIO Having Count(Distinct B.QUOTA_SOCIO) > 1
		Union All
		Select A.LIG_ID_LOCACAO, D.LIG_ID_PROPRIETARIO, 'contrato de administração'
			From locacao_imoveis A Join contrato_adm C On C.LIG_ID_IMOVEL = A.LIG_ID_IMOVEL And C.ATIVO = 'True'
			Join contrato_adm_repasse D On D.LIG_ID_CONTRATO = C.ID_CONTRATO
			Where A.LIG_ID_LOCACAO In (${locacoes})
			Group By A.LIG_ID_LOCACAO, D.LIG_ID_PROPRIETARIO Having Count(Distinct D.QUOTA) > 1 Or Count(Distinct D.PERC_TAXA_ADM) > 1`, { codigo });
	return linhas.map((l) => `Locação ${l.LOCACAO}: o proprietário ${l.PROPRIETARIO} tem cotas diferentes entre os imóveis (${l.ORIGEM}).`);
}

async function faturar(req, id, opcoes = {}) {
	const definitivo = opcoes.definitivo === true || ['true', 'S', '1'].includes(String(opcoes.definitivo));
	const conferencia = opcoes.conferencia === true;
	const codigo = conferencia ? int(id) : ordens.codigoReal(id);
	const usuario = int(req && req.userId);
	const filtroFilial = opcoes.filtroFilial || '';

	const executarFaturamento = async (t) => {
		const [ordem] = await consultar(t, `Select O.ID_ORDEM, O.LIG_ID_FILIAL, IFNULL(O.SITUACAO, 'A') AS SITUACAO, ${DATA('O.DATA_REFER_FATUR')} AS DATA_REFER_FATUR,
				${DATA('O.DATA_FATURAMENTO')} AS DATA_FATURAMENTO, O.CONSIDERAR_PARCELAS, O.CONSIDERAR_EXTRAS, O.CONSIDERAR_FATURLOJA, O.DECIMO_TERCEIRO,
				IFNULL(O.LIG_TIPO_RECEBIMENTO_EXTRAS, 0) AS LIG_TIPO_RECEBIMENTO_EXTRAS, ${DATA('O.DATA_VENCIMENTO_EXTRAS')} AS DATA_VENCIMENTO_EXTRAS,
				IFNULL(O.LIG_ID_PLANO_FINANCEIRO, 0) AS LIG_ID_PLANO_FINANCEIRO
			From ordens_locacao_parcelas O Where O.ID_ORDEM = :codigo ${filtroFilial} FOR UPDATE`, { codigo });
		if (!ordem) throw new ErroOrdem('nao_encontrado', `Ordem de aluguel ${codigo} não encontrada.`);
		for (const k of ['CONSIDERAR_PARCELAS', 'CONSIDERAR_EXTRAS', 'CONSIDERAR_FATURLOJA', 'DECIMO_TERCEIRO']) ordem[k] = txt(ordem[k]) === 'S' ? 'S' : 'N';
		const situacaoAntes = txt(ordem.SITUACAO) || 'A';
		if (!conferencia && situacaoAntes === 'F') throw new ErroOrdem('em_uso', `A ordem ${codigo} já foi faturada definitivamente.`);
		if (!conferencia && situacaoAntes === 'C') throw new ErroOrdem('em_uso', `A ordem ${codigo} está cancelada e não pode ser faturada.`);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(ordem.DATA_REFER_FATUR || '') || ordem.DATA_REFER_FATUR.startsWith('0000')) {
			throw new ErroOrdem('invalido', `A ordem ${codigo} está sem o mês de referência.`, { erros: ['Informe o mês de referência da ordem.'] });
		}
		const parametros = await parametrosDaFilial(t, ordem.LIG_ID_FILIAL);
		const faltando = [];
		if (parametros.codLocacao <= 0) faltando.push('O código padrão do serviço de locação não foi configurado nos parâmetros da imobiliária da empresa.');
		if (parametros.codFaturLoja <= 0) faltando.push('O código padrão do serviço de faturamento de loja não foi configurado nos parâmetros da imobiliária da empresa.');
		if (parametros.codTaxaAdm <= 0) faltando.push('O código padrão da taxa administrativa não foi configurado nos parâmetros da imobiliária da empresa.');
		if (faltando.length) throw new ErroOrdem('invalido', faltando.join(' '), { erros: faltando });
		if (!conferencia) {
			const cotas = await cotasDiferentes(t, codigo);
			if (cotas.length) {
				throw new ErroOrdem('invalido', 'Há proprietários com cotas diferentes em imóveis da mesma locação: o rateio do aluguel sairia errado. Corrija as cotas antes de faturar.', { erros: cotas });
			}
		}

		const antes = { situacao: situacaoAntes, ...(await totais(t, codigo)) };
		const c = novoContexto(t, ordem, parametros, { definitivo, usuario, tabelasIR: await tabelasIR(t, ordem.DATA_REFER_FATUR) });

		if (conferencia) await apagarTitulosDaOrdem(t, codigo);
		// Limpeza do movimento da ordem: tudo volta a "Em aberto", sem ligação com o movimento (a ligação com a ordem fica)
		await executar(t, 'Delete from mvto_locacoes Where LIG_ID_ORDEM = :codigo', { codigo });
		await executar(t, 'Delete from ordens_locacoes_contratoadm where LIG_ID_ORDEM = :codigo', { codigo });
		for (const tabela of ['locacao_parcelas', 'locacao_decimo', 'locacao_extras', 'locacao_faturloja']) {
			await executar(t, `update ${tabela} set SITUACAO = 'A', LIG_ID_MVTO_LOCA = 0 Where LIG_ID_ORDEM = :codigo`, { codigo });
		}

		if (ordem.CONSIDERAR_PARCELAS === 'S') await faturarParcelas(c);
		if (ordem.DECIMO_TERCEIRO === 'S') await faturarDecimo(c);
		if (ordem.CONSIDERAR_FATURLOJA === 'S') await faturarFaturLoja(c);
		if (ordem.CONSIDERAR_EXTRAS === 'S') await faturarExtras(c);

		c.st.bAgruparDecimo = false;
		c.st.iContagemAgruparDecimo = 0;
		if (definitivo) {
			if (ordem.CONSIDERAR_PARCELAS === 'S' && ordem.DECIMO_TERCEIRO === 'S') {
				await gerarContasReceber(c);
				c.st.bAgruparDecimo = true;
			} else {
				if (ordem.CONSIDERAR_EXTRAS === 'S' || ordem.CONSIDERAR_FATURLOJA === 'S') await gerarContasReceberSemRepasse(c);
				await gerarContasReceber(c);
			}
		}

		const [gerou] = await consultar(t, 'Select ID_CONTROLE from mvto_locacoes where LIG_ID_ORDEM = :codigo limit 1', { codigo });
		if (!gerou) {
			const mensagem = `Não foram gerados lançamentos da ordem ${codigo}. Verifique a situação dos imóveis, das locações, dos proprietários e dos contratos de administração.`;
			throw new ErroOrdem('invalido', mensagem, { erros: [mensagem], avisos: c.avisos });
		}
		await atualizarLocacaoParcelas(c);
		await executar(t, 'Update ordens_locacao_parcelas Set SITUACAO = :sit, LIG_ID_LOTE_CONTABIL = 0, DATA_FATURAMENTO = :hoje Where ID_ORDEM = :codigo',
			{ sit: c.sit, hoje: c.hoje, codigo });
		// Contratos de administração ativos no momento do faturamento
		const contratos = await consultar(t, `select DISTINCT m.LIG_ID_LOCACAO, m.LIG_ID_IMOVEL, coalesce(a.ID_CONTRATO,0) as ID_CONTRATO
			from mvto_locacoes m join locacao_imoveis b on b.LIG_ID_LOCACAO = m.LIG_ID_LOCACAO left join contrato_adm a on a.LIG_ID_IMOVEL = b.LIG_ID_IMOVEL
			where m.LIG_ID_ORDEM = :codigo`, { codigo });
		for (const ct of contratos) {
			await executar(t, 'Insert into ordens_locacoes_contratoadm (LIG_ID_ORDEM, ID_IMOVEL, ID_CONTRATO_ADM) values (:codigo, :imovel, :contrato)',
				{ codigo, imovel: int(ct.LIG_ID_IMOVEL), contrato: int(ct.ID_CONTRATO) });
		}
		if (definitivo) c.logs.push(['5', `FATURAMENTO LOCAÇÃO DEFINITIVO  ${codigo}`]);

		// Agrupamento aluguel + 13º (no desktop, etapa depois do commit; aqui na mesma transação)
		let agrupados = 0;
		if (definitivo && ordem.CONSIDERAR_PARCELAS === 'S' && ordem.DECIMO_TERCEIRO === 'S' && c.st.bAgruparDecimo && c.st.iContagemAgruparDecimo > 1) {
			agrupados = await gerarAgrupamento(c);
		}

		const movimento = await totais(t, codigo);
		const titulos = c.titulos.filter((x) => !x.agrupado);
		const resultado = {
			codigo,
			situacao: c.sit,
			movimento,
			titulos: { qtd: titulos.length, valor: calc.dec2(titulos.reduce((s, x) => s + x.valor, 0)), agrupados },
			avisos: c.avisos,
			logs: c.logs,
			antes,
			depois: { situacao: c.sit, ...movimento, titulos: titulos.length },
		};
		resultado.message = definitivo
			? `Ordem ${codigo} faturada: ${movimento.qtd} lançamento(s) e ${titulos.length} título(s) gerados${agrupados ? `, ${agrupados} agrupamento(s)` : ''}.`
			: `Prévia da ordem ${codigo} gerada: ${movimento.qtd} lançamento(s).`;
		return resultado;
	};

	if (opcoes.transaction) return executarFaturamento(opcoes.transaction);
	return principal.transaction((t) => executarFaturamento(t));
}

module.exports = { faturar, tabelasIR, apagarTitulosDaOrdem };
