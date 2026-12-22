const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const { rtfParaTexto } = require('../../utils/rtf_texto');
const filtros = require('../../controllers/imobiliaria/locacao_filtros');
const calculo = require('./locacao_calculo');
const boxLocado = require('./box_locado');

/*
 * Imobiliária > Contratos de locação (SAX desktop: IMOBILIARIA/forms_consulta/u_consultalocacoes.pas,
 * forms_cadastro/u_cadastrolocacoes.pas, u_cancelarLocacao.pas, u_duplicarLocacao.pas e data_module/u_dm_Locacao.pas,
 * revisados no commit 5cdb50e05 do develop): regras do contrato, sem HTTP.
 *   - empresa (existente e liberada), locatário, vigência (final igual ou depois da inicial), dias de fechamento e de
 *     vencimento obrigatórios; primeiro fiador obrigatório para quem não é supervisor (como o desktop); bens/garantias
 *     do primeiro fiador quando há primeiro fiador; fiadores diferentes entre si e do locatário;
 *   - imóveis: ao menos um, sem repetir, existentes; imóvel em outra locação ativa com vigência sobreposta é recusado;
 *   - descontos: de imóveis do contrato, período válido, valor ou percentual (0 a 100), sem períodos sobrepostos;
 *   - parcelas e 13º calculados aqui (services/imobiliaria/locacao_calculo.js); na alteração, as faturadas e em prévia
 *     ficam como estão e as abertas são recalculadas quando muda algo que afeta o cálculo; a tela pode trocar o
 *     vencimento de uma parcela em aberto e, com a permissão 449.12, o valor;
 *   - contrato inativo ou cancelado não é alterado (ative antes); contrato aprovado não troca imóveis, descontos,
 *     vigência nem dias de fechamento/vencimento (o que mudaria as parcelas);
 *   - imóveis do contrato ativo ficam "locados" (boxes.STATUS_LOCACAO = 1); os que saem do contrato (ou com o contrato
 *     cancelado, desativado ou excluído) voltam a livres se não estiverem em outra locação ativa;
 *   - exclusão tudo ou nada, bloqueada (409) por parcela, Res Sperata ou extra faturado, ou movimento definitivo nas
 *     ordens de aluguel (o caminho é cancelar); o histórico (locacao_auditoria) fica;
 *   - cancelar/desativar: parcelas, 13º, descontos, extras, faturamento de loja e Res Sperata não faturados ficam
 *     cancelados; ativar devolve para em aberto só a última versão de cada parcela (as canceladas que ficaram de
 *     recálculos antigos continuam canceladas — o desktop reabria todas e repetia parcelas);
 *   - Res Sperata (luvas) nesta fase só é lida: gerar, atualizar e estornar continuam no desktop.
 * Contratos de empresas não liberadas ao usuário não aparecem e respondem "não encontrado".
 */

class ErroLocacao extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const TIPOS_ANEXO = { '.JPG': 'image/jpeg', '.JPEG': 'image/jpeg', '.PDF': 'application/pdf' };
const TAMANHO_MAX_ANEXO = 1.5 * 1024 * 1024;
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];
const SITUACOES_PARCELA = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agoraHora = () => new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false });
const dataSql = filtros.dataSql;
const dataValida = filtros.dataValida;
const ausente = (erro) => TABELA_AUSENTE.includes(erro && (erro.original || erro).code);
const semTabela = (padrao) => (e) => (ausente(e) ? padrao : Promise.reject(e));
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const arred = (v, casas = 2) => Math.round((Number(v) + Number.EPSILON) * 10 ** casas) / 10 ** casas;
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) && !Number.isNaN(Date.parse(String(v).slice(0, 10))) ? String(v).slice(0, 10) : '');
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const nomeEmpresa = "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL))";
const fmt = (v, casas = 2) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const tipoImovel = (t) => (String(t || '').toUpperCase() === 'S' ? 'S' : 'B');
const chave = (p) => `${Number(p.imovel)}|${tipoImovel(p.tipo_imovel)}|${Number(p.parcela)}`;
const invalido = (problemas) => new ErroLocacao('invalido', problemas.join(' '), { erros: problemas });

// ---------------------------------------------------------------- leitura

/** Identificação dos imóveis (box ou sub-box antigo): Map 'B|12' → { nome, ativo, valor_sugerido }. */
async function dadosImoveis(lista, transaction) {
	const mapa = new Map();
	const boxes = [...new Set(lista.filter((i) => tipoImovel(i.tipo_imovel) === 'B').map((i) => Number(i.imovel)).filter((c) => c > 0))];
	const subs = [...new Set(lista.filter((i) => tipoImovel(i.tipo_imovel) === 'S').map((i) => Number(i.imovel)).filter((c) => c > 0))];
	if (boxes.length) {
		(await consultar(`SELECT ID_BOX codigo, TRIM(NUMERO) nome, IF(ATIVO = 'True', 'S', 'N') ativo, VALOR_LOCACAO_SUGERIDO valor_sugerido, AREA_INTERNA area
			FROM boxes WHERE ID_BOX IN (:boxes)`, { boxes }, transaction))
			.forEach((b) => mapa.set(`B|${b.codigo}`, { nome: b.nome || '', ativo: b.ativo, valor_sugerido: Number(b.valor_sugerido) || 0, area: Number(b.area) || 0 }));
	}
	if (subs.length) {
		(await consultar(`SELECT ID_SUBBOX codigo, TRIM(IDENTIFICACAO) nome, IF(ATIVO = 'True', 'S', 'N') ativo, VALOR_LOCACAO_SUGERIDO valor_sugerido, AREA_INTERNA area
			FROM box_subbox WHERE ID_SUBBOX IN (:subs)`, { subs }, transaction).catch(semTabela([])))
			.forEach((b) => mapa.set(`S|${b.codigo}`, { nome: b.nome || '', ativo: b.ativo, valor_sugerido: Number(b.valor_sugerido) || 0, area: Number(b.area) || 0 }));
	}
	return mapa;
}

/** Nome dos clientes: Map código → { nome, fantasia, documento }. */
async function clientes(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) fantasia, TRIM(CPF) documento FROM ${filtros.publico()}.cad_clie WHERE CODIGO IN (:lista)`, { lista });
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome || '', fantasia: l.fantasia || '', documento: l.documento || '' }]));
}

const lerParcela = (p, nomes) => ({
	controle: Number(p.controle), parcela: Number(p.parcela), imovel: Number(p.imovel), tipo_imovel: tipoImovel(p.tipo_imovel),
	imovel_nome: (nomes.get(`${tipoImovel(p.tipo_imovel)}|${p.imovel}`) || {}).nome || '', inicio: p.inicio, fim: p.fim,
	dias: Number(p.dias) || 0, dias_desconto: Number(p.dias_desconto) || 0, valor_bruto: Number(p.valor_bruto ?? p.valor) || 0,
	valor_desconto: Number(p.valor_desconto) || 0, valor: Number(p.valor) || 0, vencimento: p.vencimento, dia_semana: p.dia_semana || '',
	situacao: p.situacao, situacao_nome: SITUACOES_PARCELA[p.situacao] || p.situacao, observacao: p.observacao || '',
	alterou_vencimento: p.alterou_vencimento === 'S' ? 'S' : 'N', ordem: Number(p.ordem) || 0, tipo_recebimento: Number(p.tipo_recebimento) || 0,
});

const SELECT_PARCELAS = `SELECT ID_CONTROLE controle, PARCELA parcela, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel,
	${dataSql('DATA_INICIAL_CALCULO')} inicio, ${dataSql('DATA_FINAL_CALCULO')} fim, QTDE_DIAS_CALCULO dias, QTDE_DIAS_DESCONTO dias_desconto,
	VALOR_BRUTO valor_bruto, VALOR_DESCONTO valor_desconto, VALOR valor, ${dataSql('VENCIMENTO')} vencimento, DIA_SEMANA dia_semana,
	SITUACAO situacao, OBSERVACAO observacao, ALTEROU_VENCIMENTO alterou_vencimento, LIG_ID_ORDEM ordem, LIG_TIPO_RECEBIMENTO tipo_recebimento
	FROM locacao_parcelas`;

/** Registro completo no formato da tela (sem o conteúdo dos anexos). */
async function ler(codigo, liberadas = null) {
	if (!codigo) return null;
	const [l] = await consultar(`SELECT L.ID_LOCACAO numero, L.LIG_ID_FILIAL filial, ${nomeEmpresa} empresa_nome, L.LIG_ID_LOCATARIO locatario,
		L.LIG_ID_REPRESENTANTE representante, COALESCE(L.LIG_ID_FIADOR1, 0) fiador1, COALESCE(L.LIG_ID_FIADOR2, 0) fiador2,
		COALESCE(L.BENS_GARANTIAS_FIADOR1, '') bens_fiador1, COALESCE(L.BENS_GARANTIAS_FIADOR2, '') bens_fiador2,
		${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final, L.DURACAO_CONTRATO duracao,
		L.DIA_FECHAMENTO dia_fechamento, L.DIA_VENCIMENTO dia_vencimento, COALESCE(L.QTDE_PARCELAS, 0) qtde_parcelas,
		L.LIG_ID_TIPO_RECEBIMENTO tipo_recebimento, L.LIG_ID_FORMA_PAGAMENTO forma_pagamento, L.LIG_ID_INDICE_FINANCEIRO indice_financeiro,
		L.LIG_ID_RELATORIO relatorio, COALESCE(L.VALOR_MINIMO_FATUR, 0) valor_minimo_fatur, COALESCE(L.PERC_FATUR, 0) perc_fatur,
		${dataSql('L.DATA_CARENCIA_FATUR')} data_carencia_fatur, COALESCE(L.VALOR_MULTA, 0) valor_multa,
		IF(L.CALCULAR_13_SALARIO = 'S', 'S', 'N') calcular_13, IF(L.FATUR_LOJA_DECIMO = 'D', 'D', 'S') fatur_loja_decimo,
		L.TAXA_REPASSE_13_SALARIO taxa_repasse_13, IF(L.UNIFICAR_IMOVEIS = 'S', 'S', 'N') unificar_imoveis,
		IF(L.AGRUPAR_BOLETO = 'S', 'S', 'N') agrupar_boleto, IF(L.CALCULAR_IRRF = 'S', 'S', 'N') calcular_irrf,
		L.VALOR_RES_SPERATA valor_res_sperata, COALESCE(L.DIA_VENCIMENTO_RES_SPERATA, 0) dia_vencimento_res_sperata,
		${dataSql('L.DATA_PRIMEIRA_PARCELA_SPERATA')} data_primeira_parcela_sperata, L.LIG_ID_TIPRECE_LUVA tipo_recebimento_luva,
		${dataSql('L.DATA_APROVACAO')} data_aprovacao, ${dataSql('L.DATA_CANCELAMENTO')} data_cancelamento, ${dataSql('L.DATA_DUPLICACAO')} data_duplicacao,
		IF(L.ATIVO = 'True', 'S', 'N') ativo, ${SQL.situacao()} situacao, L.TOTAL_LOCACAO valor_total,
		${dataSql('L.DATA_CADASTRO')} data_cadastro, ${dataSql('L.DATA_ALTERACAO')} data_alteracao,
		${SQL.indice()} indice_nome, ${SQL.tipoRecebimento()} tipo_recebimento_nome,
		(SELECT TRIM(f.DESCRICAO) FROM ${filtros.publico()}.cad_fpgt f WHERE f.CODIGO = L.LIG_ID_FORMA_PAGAMENTO) forma_pagamento_nome
		FROM locacoes L LEFT JOIN empresas e ON e.FILIAL = L.LIG_ID_FILIAL WHERE L.ID_LOCACAO = :codigo`, { codigo });
	if (!l || (liberadas && !liberadas.includes(Number(l.filial)))) return null;

	const [imoveis, descontos, parcelas, decimos, luvas, anexos, [canceladas]] = await Promise.all([
		consultar(`SELECT ID_CONTROLE controle, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel, VALOR_LOCACAO valor_locacao, COALESCE(MENSAL_ANUAL, 'M') mensal_anual,
			VALOR_ULTIMO_REAJUSTE valor_ultimo_reajuste, ${dataSql('DATA_ULTIMO_REAJUSTE')} data_ultimo_reajuste, LIG_ID_REAJUSTE reajuste,
			(SELECT ra.VALOR_INDICE FROM reajuste_aluguel ra WHERE ra.ID_REAJUSTE = locacao_imoveis.LIG_ID_REAJUSTE) indice_reajuste
			FROM locacao_imoveis WHERE LIG_ID_LOCACAO = :codigo ORDER BY ID_CONTROLE`, { codigo }),
		consultar(`SELECT ID_CONTROLE controle, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel, ${dataSql('VIGENCIA_INICIAL')} vigencia_inicial,
			${dataSql('VIGENCIA_FINAL')} vigencia_final, VALOR_DESCONTO valor_desconto, PERC_DESCONTO perc_desconto, SITUACAO situacao
			FROM locacao_descontos WHERE LIG_ID_LOCACAO = :codigo ORDER BY LIG_ID_IMOVEL, TIPO_IMOVEL, VIGENCIA_INICIAL`, { codigo }),
		consultar(`${SELECT_PARCELAS} WHERE LIG_ID_LOCACAO = :codigo AND SITUACAO <> 'C' ORDER BY PARCELA, LIG_ID_IMOVEL, ID_CONTROLE`, { codigo }),
		consultar(`SELECT ID_CONTROLE controle, PARCELA parcela, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel, VALOR valor, ${dataSql('VENCIMENTO')} vencimento,
			${dataSql('DATA_INICIAL_PERIODO')} inicio, ${dataSql('DATA_FINAL_PERIODO')} fim, SITUACAO situacao
			FROM locacao_decimo WHERE LIG_ID_LOCACAO = :codigo AND SITUACAO <> 'C' ORDER BY PARCELA, LIG_ID_IMOVEL`, { codigo }),
		consultar(`SELECT ID_CONTROLE controle, PARCELA parcela, VALOR valor, ${dataSql('VENCIMENTO')} vencimento, SITUACAO situacao, PRAZO prazo,
			LIG_TIPO_RECEBIMENTO tipo_recebimento, IF(REPASSAR = 'S', 'S', 'N') repassar
			FROM locacao_luvas WHERE LIG_ID_LOCACAO = :codigo ORDER BY PARCELA`, { codigo }),
		consultar(`SELECT ID_ANEXO id, DESCRICAO descricao, UPPER(TIPO_ARQUIVO) tipo, LENGTH(BLOB_ANEXO) tamanho, ${dataSql('DATA_CADASTRO')} data_cadastro
			FROM anexos_locacao WHERE LIG_ID_LOCACAO = :codigo ORDER BY ID_ANEXO`, { codigo }),
		consultar("SELECT COUNT(*) qtd FROM locacao_parcelas WHERE LIG_ID_LOCACAO = :codigo AND SITUACAO = 'C'", { codigo }),
	]);
	const nomes = await dadosImoveis([...imoveis, ...descontos, ...parcelas, ...decimos]);
	const pessoas = await clientes([l.locatario, l.representante, l.fiador1, l.fiador2]);
	const nomeDe = (c) => (pessoas.get(Number(c)) || {}).nome || '';
	const nomeImovel = (x) => (nomes.get(`${tipoImovel(x.tipo_imovel)}|${x.imovel}`) || {}).nome || '';
	const situacaoNome = (s) => SITUACOES_PARCELA[s] || s;
	const listaParcelas = parcelas.map((p) => lerParcela(p, nomes));

	return {
		...l,
		codigo: codificar(l.numero),
		numero: Number(l.numero),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: nomeDe(l.locatario),
		locatario_fantasia: (pessoas.get(Number(l.locatario)) || {}).fantasia || '',
		locatario_documento: (pessoas.get(Number(l.locatario)) || {}).documento || '',
		representante: Number(l.representante) || 0,
		representante_nome: nomeDe(l.representante),
		fiador1: Number(l.fiador1) || 0,
		fiador1_nome: nomeDe(l.fiador1),
		fiador2: Number(l.fiador2) || 0,
		fiador2_nome: nomeDe(l.fiador2),
		duracao: Number(l.duracao) || 0,
		dia_fechamento: Number(l.dia_fechamento) || 0,
		dia_vencimento: Number(l.dia_vencimento) || 0,
		qtde_parcelas: Number(l.qtde_parcelas) || 0,
		tipo_recebimento: Number(l.tipo_recebimento) || 0,
		tipo_recebimento_nome: l.tipo_recebimento_nome || '',
		forma_pagamento: Number(l.forma_pagamento) || 0,
		forma_pagamento_nome: l.forma_pagamento_nome || '',
		indice_financeiro: Number(l.indice_financeiro) || 0,
		indice_nome: l.indice_nome || '',
		relatorio: Number(l.relatorio) || 0,
		valor_minimo_fatur: Number(l.valor_minimo_fatur) || 0,
		perc_fatur: Number(l.perc_fatur) || 0,
		valor_multa: Number(l.valor_multa) || 0,
		taxa_repasse_13: Number(l.taxa_repasse_13) || 0,
		valor_res_sperata: Number(l.valor_res_sperata) || 0,
		dia_vencimento_res_sperata: Number(l.dia_vencimento_res_sperata) || 0,
		tipo_recebimento_luva: Number(l.tipo_recebimento_luva) || 0,
		valor_total: Number(l.valor_total) || 0,
		aprovado: l.data_aprovacao ? 'S' : 'N',
		cancelado: l.data_cancelamento ? 'S' : 'N',
		imoveis: imoveis.map((i) => ({
			controle: Number(i.controle), imovel: Number(i.imovel), tipo_imovel: tipoImovel(i.tipo_imovel), nome: nomeImovel(i),
			valor_locacao: Number(i.valor_locacao) || 0, mensal_anual: i.mensal_anual === 'A' ? 'A' : 'M',
			valor_ultimo_reajuste: Number(i.valor_ultimo_reajuste) || 0, data_ultimo_reajuste: i.data_ultimo_reajuste, reajuste: Number(i.reajuste) || 0,
			indice_reajuste: i.indice_reajuste === null || i.indice_reajuste === undefined ? null : Number(i.indice_reajuste),
		})),
		descontos: descontos.map((d) => ({
			controle: Number(d.controle), imovel: Number(d.imovel), tipo_imovel: tipoImovel(d.tipo_imovel), imovel_nome: nomeImovel(d),
			vigencia_inicial: d.vigencia_inicial, vigencia_final: d.vigencia_final, valor_desconto: Number(d.valor_desconto) || 0,
			perc_desconto: Number(d.perc_desconto) || 0, situacao: d.situacao,
		})),
		parcelas: listaParcelas,
		parcelas_canceladas: Number(canceladas.qtd) || 0,
		decimos: decimos.map((d) => ({
			controle: Number(d.controle), parcela: Number(d.parcela), imovel: Number(d.imovel), tipo_imovel: tipoImovel(d.tipo_imovel),
			imovel_nome: nomeImovel(d), valor: Number(d.valor) || 0, vencimento: d.vencimento, inicio: d.inicio, fim: d.fim,
			situacao: d.situacao, situacao_nome: situacaoNome(d.situacao),
		})),
		luvas: luvas.map((u) => ({
			controle: Number(u.controle), parcela: Number(u.parcela), valor: Number(u.valor) || 0, vencimento: u.vencimento,
			situacao: u.situacao, situacao_nome: situacaoNome(u.situacao), prazo: Number(u.prazo) || 0,
			tipo_recebimento: Number(u.tipo_recebimento) || 0, repassar: u.repassar,
		})),
		anexos: anexos.map((x) => ({ id: Number(x.id), descricao: x.descricao || '', tipo: x.tipo || '', tamanho: Number(x.tamanho) || 0, data_cadastro: x.data_cadastro })),
		tem_parcela_faturada: listaParcelas.some((p) => p.situacao === 'F') ? 'S' : 'N',
	};
}

async function lerOuFalhar(codigo, liberadas = null) {
	const r = await ler(codigo, liberadas);
	if (!r) throw new ErroLocacao('nao_encontrado', `Contrato de locação ${codigo} não encontrado.`);
	return r;
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	numero: 'L.ID_LOCACAO',
	codigo: 'L.ID_LOCACAO',
	locatario: 'locatario_nome',
	imoveis: 'imoveis_texto',
	vigencia_final: 'L.DATA_VIGENCIA_FINAL',
	vigencia_inicial: 'L.DATA_VIGENCIA_INICIAL',
	valor_total: 'L.TOTAL_LOCACAO',
	proxima_parcela: 'proxima_parcela_vencimento',
	situacao: 'situacao',
	data_aprovacao: 'L.DATA_APROVACAO',
	filial: 'L.LIG_ID_FILIAL',
	dia_vencimento: 'L.DIA_VENCIMENTO',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, L.ID_LOCACAO DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, L.ID_LOCACAO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'L.ID_LOCACAO DESC';
}

/**
 * Listagem: busca (número do contrato ou do locatário, nome/fantasia/documento do locatário, imóvel ou empresa),
 * filtros da barra, filtro avançado, colunas escolhidas, ordem e página. liberadas: empresas do usuário (null = todas).
 */
async function listar(q, { permitido, liberadas = null }) {
	const where = ['L.ID_LOCACAO <> 0'];
	const repl = {};
	if (liberadas) where.push(liberadas.length ? `L.LIG_ID_FILIAL IN (${liberadas.map(Number).join(',')})` : '1 = 0');
	if (parseInt(q.filial, 10) > 0) { where.push('L.LIG_ID_FILIAL = :filial'); repl.filial = parseInt(q.filial, 10); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `L.ID_LOCACAO IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.situacao === 'A') where.push(`L.ATIVO = 'True' AND NOT ${dataValida('L.DATA_CANCELAMENTO')}`);
	if (q.situacao === 'I') where.push(`L.ATIVO <> 'True' AND NOT ${dataValida('L.DATA_CANCELAMENTO')}`);
	if (q.situacao === 'C') where.push(dataValida('L.DATA_CANCELAMENTO'));
	if (q.aprovacao === 'S') where.push(dataValida('L.DATA_APROVACAO'));
	if (q.aprovacao === 'N') where.push(`NOT ${dataValida('L.DATA_APROVACAO')}`);
	if (q.vigencia === 'vigente') where.push('L.DATA_VIGENCIA_INICIAL <= CURDATE() AND L.DATA_VIGENCIA_FINAL >= CURDATE()');
	if (q.vigencia === 'a_vencer') where.push('L.DATA_VIGENCIA_FINAL BETWEEN CURDATE() AND CURDATE() + INTERVAL 90 DAY');
	if (q.vigencia === 'vencida') where.push(`${dataValida('L.DATA_VIGENCIA_FINAL')} AND L.DATA_VIGENCIA_FINAL < CURDATE()`);
	// Contratos de locação vencidos (u_consultaLocacoesVencidas): fim da vigência até a data (inclusive); sem fim de vigência não entra
	if (dataIso(q.vencida_ate)) {
		where.push(`${dataValida('L.DATA_VIGENCIA_FINAL')} AND L.DATA_VIGENCIA_FINAL <= :vencidaAte`);
		repl.vencidaAte = dataIso(q.vencida_ate);
	}
	if (parseInt(q.locatario, 10) > 0) { where.push('L.LIG_ID_LOCATARIO = :locatario'); repl.locatario = parseInt(q.locatario, 10); }
	if (parseInt(q.imovel, 10) > 0) {
		where.push("EXISTS (SELECT 1 FROM locacao_imoveis lf WHERE lf.LIG_ID_LOCACAO = L.ID_LOCACAO AND lf.LIG_ID_IMOVEL = :imovel AND lf.TIPO_IMOVEL = 'B')");
		repl.imovel = parseInt(q.imovel, 10);
	}

	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = [
			`EXISTS (SELECT 1 FROM ${filtros.publico()}.cad_clie c WHERE c.CODIGO = L.LIG_ID_LOCATARIO AND (c.NOME LIKE :texto OR c.APELIDO LIKE :texto OR c.CPF LIKE :texto))`,
			"EXISTS (SELECT 1 FROM locacao_imoveis lb JOIN boxes b ON b.ID_BOX = lb.LIG_ID_IMOVEL AND lb.TIPO_IMOVEL = 'B' WHERE lb.LIG_ID_LOCACAO = L.ID_LOCACAO AND b.NUMERO LIKE :texto)",
			`COALESCE(${SQL.empresa()}, '') LIKE :texto`,
		];
		if (/^\d+$/.test(texto)) {
			busca.push('L.ID_LOCACAO = :numeroBusca', 'L.LIG_ID_LOCATARIO = :numeroBusca');
			repl.numeroBusca = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroLocacao('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM locacoes L WHERE ${condicao}`, repl);
	if (q.somente_total === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT L.ID_LOCACAO numero, L.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome, L.LIG_ID_LOCATARIO locatario,
		${SQL.locatarioNome()} locatario_nome, ${SQL.locatarioFantasia()} locatario_fantasia, ${SQL.locatarioDocumento()} locatario_documento,
		${SQL.imoveis()} imoveis_texto, ${dataSql('L.DATA_VIGENCIA_INICIAL')} vigencia_inicial, ${dataSql('L.DATA_VIGENCIA_FINAL')} vigencia_final,
		L.TOTAL_LOCACAO valor_total, L.DIA_VENCIMENTO dia_vencimento, ${dataSql('L.DATA_APROVACAO')} data_aprovacao, ${SQL.situacao()} situacao,
		${dataSql(SQL.proximaVencimento())} proxima_parcela_vencimento, ${SQL.proximaValor()} proxima_parcela_valor
		${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM locacoes L WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);

	const data = linhas.map((l) => ({
		...l,
		codigo: codificar(l.numero),
		numero: Number(l.numero),
		filial: Number(l.filial) || 0,
		empresa_nome: String(l.empresa_nome || '').trim(),
		locatario: Number(l.locatario) || 0,
		locatario_nome: l.locatario_nome || '',
		locatario_fantasia: l.locatario_fantasia || '',
		locatario_documento: l.locatario_documento || '',
		imoveis_texto: l.imoveis_texto || '',
		valor_total: Number(l.valor_total) || 0,
		dia_vencimento: Number(l.dia_vencimento) || 0,
		proxima_parcela_valor: l.proxima_parcela_vencimento ? Number(l.proxima_parcela_valor) || 0 : null,
	}));
	return { total: Number(total) || 0, data };
}

// ---------------------------------------------------------------- validação

/** Lê e limpa o que veio da tela; devolve os dados e os problemas que não dependem do banco. */
function lerDados(corpo) {
	const problemas = [];
	const inteiro = (v) => parseInt(v, 10) || 0;
	const dados = {
		filial: inteiro(corpo.filial),
		locatario: inteiro(corpo.locatario),
		representante: inteiro(corpo.representante),
		fiador1: inteiro(corpo.fiador1),
		fiador2: inteiro(corpo.fiador2),
		bens_fiador1: String(corpo.bens_fiador1 || '').trim(),
		bens_fiador2: String(corpo.bens_fiador2 || '').trim(),
		vigencia_inicial: dataIso(corpo.vigencia_inicial),
		vigencia_final: dataIso(corpo.vigencia_final),
		duracao: inteiro(corpo.duracao),
		dia_fechamento: inteiro(corpo.dia_fechamento),
		dia_vencimento: inteiro(corpo.dia_vencimento),
		tipo_recebimento: inteiro(corpo.tipo_recebimento),
		forma_pagamento: inteiro(corpo.forma_pagamento),
		indice_financeiro: inteiro(corpo.indice_financeiro),
		relatorio: inteiro(corpo.relatorio),
		data_carencia_fatur: dataIso(corpo.data_carencia_fatur),
		calcular_13: sn(corpo.calcular_13 ?? 'S'),
		fatur_loja_decimo: String(corpo.fatur_loja_decimo || '').toUpperCase() === 'D' ? 'D' : 'S',
		unificar_imoveis: sn(corpo.unificar_imoveis),
		agrupar_boleto: sn(corpo.agrupar_boleto),
		calcular_irrf: sn(corpo.calcular_irrf ?? 'S'),
		dia_vencimento_res_sperata: inteiro(corpo.dia_vencimento_res_sperata),
		data_primeira_parcela_sperata: dataIso(corpo.data_primeira_parcela_sperata),
	};
	const valor = (campo, rotulo, max) => {
		const n = numero(corpo[campo]);
		if (Number.isNaN(n) || n < 0) { problemas.push(`${rotulo}: informe um número igual ou maior que zero.`); return 0; }
		if (n > max) { problemas.push(`${rotulo}: valor acima do permitido.`); return 0; }
		return arred(n, 2);
	};
	dados.valor_minimo_fatur = valor('valor_minimo_fatur', 'Valor mínimo do faturamento da loja', 99999999);
	dados.perc_fatur = valor('perc_fatur', '% sobre o faturamento da loja', 100);
	dados.valor_multa = valor('valor_multa', 'Valor da multa', 99999999);
	dados.taxa_repasse_13 = valor('taxa_repasse_13', '% de repasse do 13º', 100);
	dados.valor_res_sperata = valor('valor_res_sperata', 'Valor da Res Sperata', 99999999);

	if (dados.filial <= 0) problemas.push('Informe a empresa.');
	if (dados.locatario <= 0) problemas.push('Escolha o locatário.');
	if (!dados.vigencia_inicial) problemas.push('Informe a data inicial da vigência.');
	if (!dados.vigencia_final) problemas.push('Informe a data final da vigência.');
	if (dados.vigencia_inicial && dados.vigencia_final && dados.vigencia_final < dados.vigencia_inicial) {
		problemas.push('A data final da vigência deve ser igual ou depois da data inicial.');
	}
	if (dados.duracao < 0 || dados.duracao > 99) problemas.push('Duração: informe a quantidade de anos (de 1 a 99).');
	if (dados.duracao <= 0 && dados.vigencia_inicial && dados.vigencia_final) {
		dados.duracao = Math.max(1, Number(dados.vigencia_final.slice(0, 4)) - Number(dados.vigencia_inicial.slice(0, 4)));
	}
	if (dados.dia_fechamento < 1 || dados.dia_fechamento > 31) problemas.push('Informe o dia de fechamento (de 1 a 31).');
	if (dados.dia_vencimento < 1 || dados.dia_vencimento > 31) problemas.push('Informe o dia de vencimento (de 1 a 31).');
	if (dados.fiador1 > 0 && !dados.bens_fiador1) problemas.push('Informe os bens/garantias do primeiro fiador.');
	if (dados.fiador2 > 0 && dados.fiador2 === dados.fiador1) problemas.push('O segundo fiador é o mesmo que o primeiro.');
	if ((dados.fiador1 > 0 && dados.fiador1 === dados.locatario) || (dados.fiador2 > 0 && dados.fiador2 === dados.locatario)) {
		problemas.push('O fiador não pode ser o próprio locatário.');
	}

	// Imóveis
	const vistos = new Set();
	dados.imoveis = [];
	(Array.isArray(corpo.imoveis) ? corpo.imoveis : []).forEach((i, n) => {
		const imovel = inteiro(i && i.imovel);
		const tipo = tipoImovel(i && i.tipo_imovel);
		const valorLocacao = numero(i && i.valor_locacao);
		const rotulo = `Imóvel ${n + 1}${imovel ? ` (cód. ${imovel})` : ''}`;
		if (imovel <= 0) { problemas.push(`${rotulo}: escolha o imóvel.`); return; }
		if (vistos.has(`${tipo}|${imovel}`)) problemas.push(`${rotulo}: está repetido na lista.`);
		vistos.add(`${tipo}|${imovel}`);
		if (Number.isNaN(valorLocacao) || valorLocacao <= 0) problemas.push(`${rotulo}: informe o valor da locação (maior que zero).`);
		else if (valorLocacao > 99999999) problemas.push(`${rotulo}: valor da locação acima do permitido.`);
		dados.imoveis.push({ imovel, tipo_imovel: tipo, valor_locacao: arred(Number(valorLocacao) || 0, 2), mensal_anual: String(i.mensal_anual || '').toUpperCase() === 'A' ? 'A' : 'M' });
	});
	if (!dados.imoveis.length) problemas.push('Inclua ao menos um imóvel no contrato.');

	// Descontos
	dados.descontos = [];
	(Array.isArray(corpo.descontos) ? corpo.descontos : []).forEach((d, n) => {
		const imovel = inteiro(d && d.imovel);
		const tipo = tipoImovel(d && d.tipo_imovel);
		const ini = dataIso(d && d.vigencia_inicial);
		const fim = dataIso(d && d.vigencia_final);
		const valorDesc = numero(d && d.valor_desconto);
		const perc = numero(d && d.perc_desconto);
		const rotulo = `Desconto ${n + 1}`;
		if (!vistos.has(`${tipo}|${imovel}`)) problemas.push(`${rotulo}: o imóvel ${imovel} não está na lista de imóveis do contrato.`);
		if (!ini || !fim) problemas.push(`${rotulo}: informe o período do desconto.`);
		else if (fim < ini) problemas.push(`${rotulo}: a data final deve ser igual ou depois da inicial.`);
		if (Number.isNaN(valorDesc) || valorDesc < 0) problemas.push(`${rotulo}: o valor não pode ser negativo.`);
		if (Number.isNaN(perc) || perc < 0 || perc > 100) problemas.push(`${rotulo}: o percentual deve ser de 0 a 100.`);
		if (!(valorDesc > 0) && !(perc > 0)) problemas.push(`${rotulo}: informe o valor ou o percentual do desconto.`);
		dados.descontos.push({
			controle: inteiro(d && d.controle), imovel, tipo_imovel: tipo, vigencia_inicial: ini, vigencia_final: fim,
			valor_desconto: arred(Number(valorDesc) || 0, 2), perc_desconto: arred(Number(perc) || 0, 2),
		});
	});
	// Períodos sobrepostos do mesmo imóvel (DescontoSobreposto)
	dados.descontos.forEach((a, i) => dados.descontos.slice(i + 1).forEach((b) => {
		if (a.imovel === b.imovel && a.tipo_imovel === b.tipo_imovel && a.vigencia_inicial && b.vigencia_inicial
			&& a.vigencia_inicial <= b.vigencia_final && b.vigencia_inicial <= a.vigencia_final) {
			problemas.push(`Os descontos de ${br(a.vigencia_inicial)} a ${br(a.vigencia_final)} e de ${br(b.vigencia_inicial)} a ${br(b.vigencia_final)} do imóvel ${a.imovel} têm períodos sobrepostos.`);
		}
	}));

	// Parcelas da tela (vencimento e valor alterados à mão)
	dados.parcelas_tela = Array.isArray(corpo.parcelas) ? corpo.parcelas : null;
	// parcelas_recalculadas: 'S' a tela calculou de novo; 'N' não mexeu (na alteração, parcelas e 13º ficam como estão)
	const recalculadas = corpo.parcelas_recalculadas ?? corpo.recalcular;
	dados.recalcular = recalculadas === undefined || recalculadas === null || recalculadas === '' ? '' : sn(recalculadas);

	// Anexos novos e removidos
	dados.anexos_novos = [];
	(Array.isArray(corpo.anexos_novos) ? corpo.anexos_novos : []).forEach((x, i) => {
		const descricao = String((x && x.descricao) || '').trim();
		let tipo = String((x && x.tipo) || '').trim().toUpperCase();
		if (tipo && !tipo.startsWith('.')) tipo = `.${tipo}`;
		const rotulo = `Anexo ${descricao || i + 1}`;
		if (!descricao) problemas.push(`Anexo ${i + 1}: informe a descrição.`);
		else if (descricao.length > 50) problemas.push(`${rotulo}: a descrição tem no máximo 50 caracteres.`);
		if (!TIPOS_ANEXO[tipo]) problemas.push(`${rotulo}: só são aceitos arquivos JPG, JPEG ou PDF.`);
		let conteudo = null;
		try { conteudo = Buffer.from(String((x && (x.conteudo_base64 || x.conteudo)) || '').replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
		if (!conteudo || !conteudo.length) problemas.push(`${rotulo}: arquivo vazio ou inválido.`);
		else if (conteudo.length > TAMANHO_MAX_ANEXO) problemas.push(`${rotulo}: o tamanho máximo do arquivo é 1,5 MB.`);
		dados.anexos_novos.push({ descricao, tipo, conteudo });
	});
	const removidos = corpo.anexos_removidos || corpo.anexos_remover;
	dados.anexos_remover = (Array.isArray(removidos) ? removidos : []).map((v) => parseInt(v, 10)).filter((v) => v > 0);
	return { dados, problemas };
}

/** Outra locação ativa com vigência sobreposta para o imóvel (ImovelEmOutraLocacao), ou null. */
async function outraLocacaoAtiva(imovel, tipo, inicio, fim, ignorar = 0, transaction) {
	const [o] = await consultar(`SELECT L.ID_LOCACAO numero, ${dataSql('L.DATA_VIGENCIA_FINAL')} fim FROM locacao_imoveis LI
		JOIN locacoes L ON L.ID_LOCACAO = LI.LIG_ID_LOCACAO
		WHERE LI.LIG_ID_IMOVEL = :imovel AND LI.TIPO_IMOVEL = :tipo AND L.ATIVO = 'True' AND L.ID_LOCACAO <> :ignorar
		AND L.DATA_VIGENCIA_INICIAL < :fim AND (L.DATA_VIGENCIA_FINAL > :inicio OR L.DATA_VIGENCIA_FINAL IS NULL OR L.DATA_VIGENCIA_FINAL < '1900-01-01')
		LIMIT 1`, { imovel, tipo, inicio, fim, ignorar }, transaction);
	return o || null;
}

/** Assinatura do que muda as parcelas (para saber se precisa recalcular). */
function assinatura(d) {
	return JSON.stringify([
		d.vigencia_inicial, d.vigencia_final, Number(d.dia_fechamento), Number(d.dia_vencimento), d.calcular_13,
		[...d.imoveis].map((i) => `${tipoImovel(i.tipo_imovel)}|${i.imovel}|${arred(i.valor_locacao)}`).sort(),
		[...d.descontos].map((x) => `${tipoImovel(x.tipo_imovel)}|${x.imovel}|${x.vigencia_inicial}|${x.vigencia_final}|${arred(x.valor_desconto)}|${arred(x.perc_desconto)}`).sort(),
	]);
}

/** Valida tudo; devolve { dados, avisos } ou lança ErroLocacao('invalido') com a lista completa. */
async function validar(corpo, { antes = null, liberadas = null, supervisor = false } = {}) {
	const { dados, problemas } = lerDados(corpo || {});
	const numeroAtual = antes ? antes.numero : 0;

	if (antes && antes.cancelado === 'S') problemas.push(`O contrato ${numeroAtual} está cancelado e não pode ser alterado.`);
	else if (antes && antes.ativo !== 'S') problemas.push(`O contrato ${numeroAtual} está inativo: ative-o (Mais ações > Ativar) antes de alterar.`);
	if (!supervisor && dados.fiador1 <= 0) problemas.push('Informe o primeiro fiador (só o supervisor grava contrato sem fiador).');

	if (dados.filial > 0) {
		const [empresa] = await consultar("SELECT FILIAL filial FROM empresas WHERE FILIAL = :filial AND COALESCE(ATIVO, 'S') <> 'N'", { filial: dados.filial });
		if (!empresa) problemas.push(`A empresa ${dados.filial} não existe ou está inativa.`);
		else if (liberadas && !liberadas.includes(dados.filial)) problemas.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}

	// Pessoas
	const pessoas = await clientes([dados.locatario, dados.representante, dados.fiador1, dados.fiador2]);
	[['locatario', 'locatário'], ['representante', 'representante legal'], ['fiador1', 'primeiro fiador'], ['fiador2', 'segundo fiador']].forEach(([campo, rotulo]) => {
		if (dados[campo] > 0 && !pessoas.has(dados[campo])) problemas.push(`O ${rotulo} (cód. ${dados[campo]}) não existe no cadastro de clientes.`);
	});

	// Cadastros auxiliares
	const confere = async (codigo, sql, mensagem) => {
		if (!codigo) return;
		const [x] = await consultar(sql, { c: codigo }).catch(semTabela([{}]));
		if (!x) problemas.push(mensagem);
	};
	await confere(dados.tipo_recebimento, `SELECT CODIGO FROM ${filtros.financeiro()}.tip_rece WHERE CODIGO = :c`, `O tipo de recebimento ${dados.tipo_recebimento} não existe.`);
	await confere(dados.indice_financeiro, `SELECT ID FROM ${filtros.financeiro()}.indice_financeiro WHERE ID = :c`, `O índice financeiro ${dados.indice_financeiro} não existe.`);
	await confere(dados.forma_pagamento, `SELECT CODIGO FROM ${filtros.publico()}.cad_fpgt WHERE CODIGO = :c`, `A forma de pagamento ${dados.forma_pagamento} não existe.`);
	await confere(dados.relatorio, `SELECT ID_RELATORIO FROM ${filtros.publico()}.relatorio WHERE ID_RELATORIO = :c`, `O modelo de relatório ${dados.relatorio} não existe.`);

	// Imóveis: existem, ativos (os novos) e fora de outra locação ativa com vigência sobreposta
	const nomes = await dadosImoveis(dados.imoveis);
	const atuais = new Set(antes ? antes.imoveis.map((i) => `${i.tipo_imovel}|${i.imovel}`) : []);
	for (const i of dados.imoveis) {
		const k = `${i.tipo_imovel}|${i.imovel}`;
		const im = nomes.get(k);
		if (!im) { problemas.push(`O imóvel ${i.imovel} não existe.`); continue; }
		i.nome = im.nome;
		if (im.ativo !== 'S' && !atuais.has(k)) problemas.push(`O imóvel ${im.nome} (cód. ${i.imovel}) está inativo.`);
		if (dados.vigencia_inicial && dados.vigencia_final) {
			const outra = await outraLocacaoAtiva(i.imovel, i.tipo_imovel, dados.vigencia_inicial, dados.vigencia_final, numeroAtual);
			if (outra) problemas.push(`O imóvel ${im.nome} está na locação ativa ${outra.numero}${outra.fim ? `, com vigência final em ${br(outra.fim)}` : ''}.`);
		}
	}

	// Na alteração: imóvel com parcela faturada não sai do contrato; contrato aprovado não muda o que afeta as parcelas
	if (antes) {
		const ficam = new Set(dados.imoveis.map((i) => `${i.tipo_imovel}|${i.imovel}`));
		antes.imoveis.filter((i) => !ficam.has(`${i.tipo_imovel}|${i.imovel}`)).forEach((i) => {
			if (antes.parcelas.some((p) => p.imovel === i.imovel && p.tipo_imovel === i.tipo_imovel && ['F', 'P'].includes(p.situacao))) {
				problemas.push(`O imóvel ${i.nome || i.imovel} tem parcelas faturadas ou em prévia e não pode sair do contrato.`);
			}
		});
		const faturados = new Map(antes.descontos.filter((x) => x.situacao === 'F').map((x) => [x.controle, x]));
		faturados.forEach((x) => {
			const novo = dados.descontos.find((d) => d.controle === x.controle);
			if (!novo || novo.vigencia_inicial !== x.vigencia_inicial || novo.vigencia_final !== x.vigencia_final
				|| arred(novo.valor_desconto) !== arred(x.valor_desconto) || arred(novo.perc_desconto) !== arred(x.perc_desconto)) {
				problemas.push(`O desconto de ${br(x.vigencia_inicial)} a ${br(x.vigencia_final)} já foi faturado e não pode ser alterado nem removido.`);
			}
		});
		if (antes.aprovado === 'S' && assinatura(dados) !== assinatura(antes)) {
			problemas.push(`O contrato foi aprovado em ${br(antes.data_aprovacao)}: imóveis, descontos, vigência, dias de fechamento/vencimento e 13º não podem ser alterados.`);
		}
		const existentes = new Set(antes.anexos.map((x) => x.id));
		dados.anexos_remover = dados.anexos_remover.filter((id) => existentes.has(id));
	} else {
		dados.anexos_remover = [];
	}

	if (problemas.length) throw invalido(problemas);
	const avisos = [];
	if (!dados.tipo_recebimento) avisos.push('O contrato está sem tipo de recebimento: as parcelas vão para o contas a receber sem ele.');
	return { dados, avisos };
}

// ---------------------------------------------------------------- parcelas

/**
 * Parcelas finais do contrato: calcula (inclusão, ou alteração com mudança no que afeta o cálculo) ou mantém as do
 * banco, e aplica os ajustes da tela nas parcelas em aberto (vencimento; valor com a permissão 449.12).
 * Devolve { parcelas, decimos, quantidade, recalculadas, avisos }.
 */
function montarParcelas(dados, antes, { podeAlterarValor = false } = {}) {
	const existentes = antes ? antes.parcelas : [];
	const mudou = antes && assinatura(dados) !== assinatura(antes);
	const avisos = [];
	if (antes && dados.recalcular === 'N' && mudou) {
		throw invalido(['Houve alterações que afetam as parcelas (vigência, dias de fechamento/vencimento, 13º, imóveis ou descontos): recalcule as parcelas antes de gravar.']);
	}
	const recalcular = !antes || dados.recalcular === 'S' || (dados.recalcular !== 'N' && mudou);
	let base;
	let quantidade;
	if (recalcular) {
		const r = calculo.calcular(dados, existentes, { hoje: hoje() });
		base = r.parcelas;
		quantidade = r.quantidade;
	} else {
		base = existentes.map((p) => ({ ...p, mantida: p.situacao === 'A' ? 'N' : 'S' }));
		quantidade = antes.qtde_parcelas || Math.max(0, ...existentes.map((p) => p.parcela));
	}
	const tela = new Map((dados.parcelas_tela || []).map((p) => [chave(p), p]));
	const parcelas = base.map((p) => {
		if (p.situacao !== 'A') return p;
		const t = tela.get(chave(p));
		if (!t) return p;
		const ajustada = { ...p };
		const venc = dataIso(t.vencimento);
		if (venc && venc !== p.vencimento) {
			ajustada.vencimento = venc;
			ajustada.dia_semana = calculo.diaSemana(venc);
			ajustada.alterou_vencimento = 'S';
		}
		const valorTela = numero(t.valor);
		if (!Number.isNaN(valorTela) && t.valor !== undefined && t.valor !== null && t.valor !== '' && Math.abs(arred(valorTela) - p.valor) > 0.009) {
			if (!podeAlterarValor) avisos.push(`Parcela ${p.parcela}: o valor alterado na tela foi ignorado (precisa da permissão Alterar Valor da Parcela, 449.12).`);
			else if (valorTela < 0) avisos.push(`Parcela ${p.parcela}: valor negativo ignorado.`);
			else {
				ajustada.valor = arred(valorTela);
				ajustada.observacao = `${p.observacao ? `${p.observacao} ` : ''}Valor alterado em ${br(hoje())}.`;
			}
		}
		if (t.observacao !== undefined && String(t.observacao).trim() && String(t.observacao).trim() !== ajustada.observacao) {
			ajustada.observacao = String(t.observacao).trim();
		}
		const igual = ajustada.vencimento === p.vencimento && ajustada.valor === p.valor && ajustada.observacao === p.observacao;
		return igual ? p : ajustada;
	});
	if (!parcelas.length) throw invalido(['Não foi possível gerar as parcelas: confira a vigência e os imóveis.']);
	// Sem recálculo e sem ajuste da tela: parcelas e 13º ficam exatamente como estão no banco
	const ajustou = parcelas.some((p, i) => p !== base[i]);
	if (antes && !recalcular && !ajustou) return { manter: true, parcelas, decimos: [], quantidade, recalculadas: false, avisos };
	const decimos = calculo.decimosDas(parcelas, dados.calcular_13);
	if (recalcular && antes) avisos.push('As parcelas em aberto foram recalculadas.');
	return { parcelas, decimos, quantidade, recalculadas: recalcular, avisos };
}

/** POST /locacao/calcular_parcelas — calcula sem gravar (na alteração, mantém as faturadas e em prévia). */
async function calcularParcelas(corpo, { liberadas = null } = {}) {
	const { dados, problemas } = lerDados(corpo || {});
	// Para calcular basta o que entra no cálculo
	const essenciais = problemas.filter((p) => /vigência|fechamento|vencimento|Imóvel|imóvel|Desconto|desconto/.test(p));
	if (essenciais.length) throw invalido(essenciais);
	const antes = corpo && corpo.codigo ? await lerOuFalhar(codigoReal(corpo.codigo), liberadas) : null;
	const nomes = await dadosImoveis(dados.imoveis);
	dados.imoveis.forEach((i) => { i.nome = (nomes.get(`${i.tipo_imovel}|${i.imovel}`) || {}).nome || ''; });
	const r = calculo.calcular(dados, antes ? antes.parcelas : [], { hoje: hoje() });
	const avisos = [];
	if (antes && antes.parcelas.some((p) => p.situacao !== 'A')) avisos.push('As parcelas faturadas ou em prévia foram mantidas como estão.');
	if (!dados.tipo_recebimento) avisos.push('Informe o tipo de recebimento: as parcelas vão para o contas a receber.');
	const total = arred(r.parcelas.reduce((t, p) => t + p.valor, 0));
	return { parcelas: r.parcelas, decimos: r.decimos, quantidade: r.quantidade, total, avisos };
}

// ---------------------------------------------------------------- gravação

/** Situação dos imóveis do contrato no cadastro de boxes (1 = locado, 0 = livre). Livre só se não estiver em outra locação ativa. */
async function statusImoveis(lista, status, numeroLocacao, transaction) {
	for (const i of lista) {
		const tabela = i.tipo_imovel === 'S' ? 'box_subbox' : 'boxes';
		const coluna = i.tipo_imovel === 'S' ? 'ID_SUBBOX' : 'ID_BOX';
		if (status === 1) {
			await executar(`UPDATE ${tabela} SET STATUS_LOCACAO = 1 WHERE ${coluna} = :imovel`, { imovel: i.imovel }, transaction).catch(semTabela(null));
		} else {
			// O mesmo box pode estar numa locação ativa do Shopping: continua locado
			if (i.tipo_imovel !== 'S' && await boxLocado.locadoNoShopping(i.imovel, { transaction })) continue;
			await executar(`UPDATE ${tabela} SET STATUS_LOCACAO = 0 WHERE ${coluna} = :imovel AND NOT EXISTS (SELECT 1 FROM locacao_imoveis LI
				JOIN locacoes L ON L.ID_LOCACAO = LI.LIG_ID_LOCACAO WHERE LI.LIG_ID_IMOVEL = :imovel AND LI.TIPO_IMOVEL = :tipo AND L.ATIVO = 'True'
				AND L.ID_LOCACAO <> :locacao)`, { imovel: i.imovel, tipo: i.tipo_imovel, locacao: numeroLocacao }, transaction).catch(semTabela(null));
		}
	}
}

async function gravarImoveis(numeroLocacao, dados, antes, transaction) {
	const atuais = antes ? antes.imoveis : [];
	const porChave = new Map(atuais.map((i) => [`${i.tipo_imovel}|${i.imovel}`, i]));
	const ficam = new Set(dados.imoveis.map((i) => `${i.tipo_imovel}|${i.imovel}`));
	const removidos = atuais.filter((i) => !ficam.has(`${i.tipo_imovel}|${i.imovel}`));
	if (removidos.length) {
		await executar('DELETE FROM locacao_imoveis WHERE ID_CONTROLE IN (:ids)', { ids: removidos.map((i) => i.controle) }, transaction);
		// Parcelas e 13º em aberto do imóvel que saiu
		for (const i of removidos) {
			await executar("DELETE FROM locacao_parcelas WHERE LIG_ID_LOCACAO = :n AND LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo AND SITUACAO = 'A'",
				{ n: numeroLocacao, imovel: i.imovel, tipo: i.tipo_imovel }, transaction);
			await executar("DELETE FROM locacao_decimo WHERE LIG_ID_LOCACAO = :n AND LIG_ID_IMOVEL = :imovel AND TIPO_IMOVEL = :tipo AND SITUACAO = 'A'",
				{ n: numeroLocacao, imovel: i.imovel, tipo: i.tipo_imovel }, transaction);
		}
	}
	for (const i of dados.imoveis) {
		const atual = porChave.get(`${i.tipo_imovel}|${i.imovel}`);
		if (atual) {
			await executar('UPDATE locacao_imoveis SET VALOR_LOCACAO = :valor, MENSAL_ANUAL = :ma WHERE ID_CONTROLE = :controle',
				{ valor: i.valor_locacao, ma: i.mensal_anual, controle: atual.controle }, transaction);
		} else {
			await executar(`INSERT INTO locacao_imoveis (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, VALOR_LOCACAO, MENSAL_ANUAL, VALOR_ULTIMO_REAJUSTE, DATA_ULTIMO_REAJUSTE)
				VALUES (:n, :imovel, :tipo, :valor, :ma, 0, '0000-00-00')`, { n: numeroLocacao, imovel: i.imovel, tipo: i.tipo_imovel, valor: i.valor_locacao, ma: i.mensal_anual }, transaction);
		}
	}
	return removidos;
}

async function gravarDescontos(numeroLocacao, dados, antes, transaction) {
	const atuais = antes ? antes.descontos : [];
	const ficam = new Set(dados.descontos.map((d) => d.controle).filter(Boolean));
	const remover = atuais.filter((d) => d.situacao !== 'F' && !ficam.has(d.controle)).map((d) => d.controle);
	if (remover.length) await executar('DELETE FROM locacao_descontos WHERE ID_CONTROLE IN (:remover)', { remover }, transaction);
	const porControle = new Map(atuais.map((d) => [d.controle, d]));
	for (const d of dados.descontos) {
		const atual = d.controle ? porControle.get(d.controle) : null;
		const valores = { n: numeroLocacao, imovel: d.imovel, tipo: d.tipo_imovel, ini: d.vigencia_inicial, fim: d.vigencia_final, valor: d.valor_desconto, perc: d.perc_desconto, hoje: hoje() };
		if (atual) {
			if (atual.situacao === 'F') continue;
			await executar(`UPDATE locacao_descontos SET LIG_ID_IMOVEL = :imovel, TIPO_IMOVEL = :tipo, VIGENCIA_INICIAL = :ini, VIGENCIA_FINAL = :fim,
				VALOR_DESCONTO = :valor, PERC_DESCONTO = :perc, DATA_ALTERACAO = :hoje WHERE ID_CONTROLE = :controle`, { ...valores, controle: atual.controle }, transaction);
		} else {
			await executar(`INSERT INTO locacao_descontos (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, VIGENCIA_INICIAL, VIGENCIA_FINAL, VALOR_DESCONTO, PERC_DESCONTO,
				SITUACAO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (:n, :imovel, :tipo, :ini, :fim, :valor, :perc, 'A', :hoje, :hoje)`, valores, transaction);
		}
	}
}

/** Grava as parcelas e o 13º em aberto (as faturadas e em prévia ficam como estão; as canceladas ficam como histórico). */
async function gravarParcelas(numeroLocacao, montagem, dados, transaction) {
	if (montagem.manter) {
		await executar("UPDATE locacao_parcelas SET LIG_TIPO_RECEBIMENTO = :t WHERE LIG_ID_LOCACAO = :n AND SITUACAO IN ('A', 'P')", { t: dados.tipo_recebimento, n: numeroLocacao }, transaction);
		return;
	}
	await executar("DELETE FROM locacao_parcelas WHERE LIG_ID_LOCACAO = :n AND SITUACAO = 'A'", { n: numeroLocacao }, transaction);
	for (const p of montagem.parcelas.filter((x) => x.situacao === 'A')) {
		await executar(`INSERT INTO locacao_parcelas (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, PARCELA, VALOR, VENCIMENTO, LIG_TIPO_RECEBIMENTO, LIG_ID_ORDEM,
			DIA_SEMANA, DATA_INICIAL_CALCULO, DATA_FINAL_CALCULO, QTDE_DIAS_CALCULO, SITUACAO, VALOR_DESCONTO, OBSERVACAO, VALOR_BRUTO, QTDE_DIAS_DESCONTO, ALTEROU_VENCIMENTO)
			VALUES (:n, :imovel, :tipo, :parcela, :valor, :venc, :tiprece, 0, :semana, :ini, :fim, :dias, 'A', :desconto, :obs, :bruto, :diasdesc, :alterou)`, {
			n: numeroLocacao, imovel: p.imovel, tipo: p.tipo_imovel, parcela: p.parcela, valor: p.valor, venc: p.vencimento, tiprece: dados.tipo_recebimento,
			semana: p.dia_semana || calculo.diaSemana(p.vencimento), ini: p.inicio, fim: p.fim, dias: p.dias, desconto: p.valor_desconto,
			obs: p.observacao || `Calculado em ${br(hoje())}`, bruto: p.valor_bruto, diasdesc: p.dias_desconto, alterou: p.alterou_vencimento === 'S' ? 'S' : 'N',
		}, transaction);
	}
	await executar("DELETE FROM locacao_decimo WHERE LIG_ID_LOCACAO = :n AND SITUACAO = 'A'", { n: numeroLocacao }, transaction);
	for (const d of montagem.decimos) {
		await executar(`INSERT INTO locacao_decimo (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, PARCELA, VALOR, VENCIMENTO, DATA_INICIAL_PERIODO, DATA_FINAL_PERIODO, SITUACAO)
			VALUES (:n, :imovel, :tipo, :parcela, :valor, :venc, :ini, :fim, 'A')`,
		{ n: numeroLocacao, imovel: d.imovel, tipo: d.tipo_imovel, parcela: d.parcela, valor: d.valor, venc: d.vencimento, ini: d.inicio, fim: d.fim }, transaction);
	}
	// Tipo de recebimento trocado vale para as parcelas em aberto e em prévia (AtualizarTipoRecebimentoParcelas)
	await executar("UPDATE locacao_parcelas SET LIG_TIPO_RECEBIMENTO = :t WHERE LIG_ID_LOCACAO = :n AND SITUACAO IN ('A', 'P')", { t: dados.tipo_recebimento, n: numeroLocacao }, transaction);
}

async function gravarAnexos(numeroLocacao, dados, transaction) {
	if (dados.anexos_remover.length) {
		await executar('DELETE FROM anexos_locacao WHERE LIG_ID_LOCACAO = :n AND ID_ANEXO IN (:ids)', { n: numeroLocacao, ids: dados.anexos_remover }, transaction);
	}
	for (const x of dados.anexos_novos) {
		await executar(`INSERT INTO anexos_locacao (LIG_ID_LOCACAO, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:n, :descricao, :tipo, :conteudo, :hoje, :hoje)`, { n: numeroLocacao, descricao: x.descricao, tipo: x.tipo, conteudo: x.conteudo, hoje: hoje() }, transaction);
	}
}

/** Registro em locacao_auditoria (histórico de observações do contrato no desktop). tipo: 'A' automático, 'M' manual. */
async function registrarAuditoria(numeroLocacao, usuario, mensagem, transaction, tipo = 'A') {
	await executar(`INSERT INTO locacao_auditoria (LIG_ID_LOCACAO, LIG_ID_USUARIO, TIPO_REGISTRO, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO, DATA_ALTERACAO)
		VALUES (:n, :usuario, :tipo, :mensagem, :hoje, :hora, :hoje)`, { n: numeroLocacao, usuario: Number(usuario) || 0, tipo, mensagem, hoje: hoje(), hora: agoraHora() }, transaction);
}

const camposLocacao = (d, montagem) => ({
	filial: d.filial, locatario: d.locatario, representante: d.representante, fiador1: d.fiador1, fiador2: d.fiador2,
	bens1: d.bens_fiador1, bens2: d.bens_fiador2, ini: d.vigencia_inicial, fim: d.vigencia_final, duracao: d.duracao,
	fech: d.dia_fechamento, venc: d.dia_vencimento, qtde: montagem.quantidade, tiprece: d.tipo_recebimento, fpgt: d.forma_pagamento,
	indice: d.indice_financeiro, relatorio: d.relatorio, minimo: d.valor_minimo_fatur, perc: d.perc_fatur, carencia: d.data_carencia_fatur || null,
	multa: d.valor_multa, c13: d.calcular_13, fl13: d.fatur_loja_decimo, taxa13: d.taxa_repasse_13, unificar: d.unificar_imoveis,
	agrupar: d.agrupar_boleto, irrf: d.calcular_irrf, total: arred(d.imoveis.reduce((t, i) => t + i.valor_locacao, 0)), hoje: hoje(),
});

/** Inclui o contrato. Devolve { registro, avisos }. */
async function incluir(corpo, { liberadas = null, supervisor = false, podeAlterarValor = false } = {}) {
	const { dados, avisos } = await validar(corpo, { liberadas, supervisor });
	const montagem = montarParcelas(dados, null, { podeAlterarValor });
	const numeroLocacao = await principal.transaction(async (transaction) => {
		// O número vem do auto-incremento no INSERT, dentro da transação: não repete com dois usuários incluindo juntos
		// (o desktop antes só previa o número e podia misturar dois contratos)
		const [id] = await principal.query(`INSERT INTO locacoes (LIG_ID_FILIAL, LIG_ID_LOCATARIO, LIG_ID_REPRESENTANTE, LIG_ID_FIADOR1, LIG_ID_FIADOR2,
			BENS_GARANTIAS_FIADOR1, BENS_GARANTIAS_FIADOR2, DATA_VIGENCIA_INICIAL, DATA_VIGENCIA_FINAL, DURACAO_CONTRATO, DIA_FECHAMENTO, DIA_VENCIMENTO,
			QTDE_PARCELAS, LIG_ID_TIPO_RECEBIMENTO, LIG_ID_FORMA_PAGAMENTO, LIG_ID_INDICE_FINANCEIRO, LIG_ID_RELATORIO, VALOR_MINIMO_FATUR, PERC_FATUR,
			DATA_CARENCIA_FATUR, VALOR_MULTA, CALCULAR_13_SALARIO, FATUR_LOJA_DECIMO, TAXA_REPASSE_13_SALARIO, UNIFICAR_IMOVEIS, AGRUPAR_BOLETO, CALCULAR_IRRF,
			TOTAL_LOCACAO, VALOR_RES_SPERATA, DIA_VENCIMENTO_RES_SPERATA, DATA_PRIMEIRA_PARCELA_SPERATA, ATIVO, SITUACAO, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:filial, :locatario, :representante, :fiador1, :fiador2, :bens1, :bens2, :ini, :fim, :duracao, :fech, :venc, :qtde, :tiprece, :fpgt,
			:indice, :relatorio, :minimo, :perc, :carencia, :multa, :c13, :fl13, :taxa13, :unificar, :agrupar, :irrf, :total, :rs, :rsdia, :rsdata,
			'True', 'A', :hoje, :hoje)`, {
			replacements: { ...camposLocacao(dados, montagem), rs: dados.valor_res_sperata, rsdia: dados.dia_vencimento_res_sperata || null, rsdata: dados.data_primeira_parcela_sperata || null },
			type: QueryTypes.INSERT, transaction,
		});
		const novo = Number(id) || 0;
		if (!novo) throw new Error('O banco não devolveu o número da locação.');
		await gravarImoveis(novo, dados, null, transaction);
		await gravarDescontos(novo, dados, null, transaction);
		await gravarParcelas(novo, montagem, dados, transaction);
		await gravarAnexos(novo, dados, transaction);
		await statusImoveis(dados.imoveis, 1, novo, transaction);
		return novo;
	});
	return { registro: await lerOuFalhar(numeroLocacao), avisos: [...avisos, ...montagem.avisos] };
}

/** Devolve { antes, depois, avisos }. */
async function alterar(id, corpo, { liberadas = null, supervisor = false, podeAlterarValor = false } = {}) {
	const numeroLocacao = codigoReal(id);
	const antes = await lerOuFalhar(numeroLocacao, liberadas);
	const { dados, avisos } = await validar(corpo, { antes, liberadas, supervisor });
	const montagem = montarParcelas(dados, antes, { podeAlterarValor });
	await principal.transaction(async (transaction) => {
		await executar(`UPDATE locacoes SET LIG_ID_FILIAL = :filial, LIG_ID_LOCATARIO = :locatario, LIG_ID_REPRESENTANTE = :representante,
			LIG_ID_FIADOR1 = :fiador1, LIG_ID_FIADOR2 = :fiador2, BENS_GARANTIAS_FIADOR1 = :bens1, BENS_GARANTIAS_FIADOR2 = :bens2,
			DATA_VIGENCIA_INICIAL = :ini, DATA_VIGENCIA_FINAL = :fim, DURACAO_CONTRATO = :duracao, DIA_FECHAMENTO = :fech, DIA_VENCIMENTO = :venc,
			QTDE_PARCELAS = :qtde, LIG_ID_TIPO_RECEBIMENTO = :tiprece, LIG_ID_FORMA_PAGAMENTO = :fpgt, LIG_ID_INDICE_FINANCEIRO = :indice,
			LIG_ID_RELATORIO = :relatorio, VALOR_MINIMO_FATUR = :minimo, PERC_FATUR = :perc, DATA_CARENCIA_FATUR = :carencia, VALOR_MULTA = :multa,
			CALCULAR_13_SALARIO = :c13, FATUR_LOJA_DECIMO = :fl13, TAXA_REPASSE_13_SALARIO = :taxa13, UNIFICAR_IMOVEIS = :unificar,
			AGRUPAR_BOLETO = :agrupar, CALCULAR_IRRF = :irrf, TOTAL_LOCACAO = :total, DATA_ALTERACAO = :hoje,
			DATA_CADASTRO = IF(DATA_CADASTRO > '1900-01-01', DATA_CADASTRO, :hoje)
			WHERE ID_LOCACAO = :n`, { ...camposLocacao(dados, montagem), n: numeroLocacao }, transaction);
		const removidos = await gravarImoveis(numeroLocacao, dados, antes, transaction);
		await gravarDescontos(numeroLocacao, dados, antes, transaction);
		await gravarParcelas(numeroLocacao, montagem, dados, transaction);
		await gravarAnexos(numeroLocacao, dados, transaction);
		await statusImoveis(dados.imoveis, 1, numeroLocacao, transaction);
		await statusImoveis(removidos, 0, numeroLocacao, transaction);
	});
	return { antes, depois: await lerOuFalhar(numeroLocacao), avisos: [...avisos, ...montagem.avisos] };
}

// ---------------------------------------------------------------- exclusão

/** O que impede a exclusão de cada contrato: Map número → ['3 parcela(s) faturada(s)', ...]. */
async function usos(numeros) {
	const porNumero = new Map();
	const somar = (n, texto) => porNumero.set(Number(n), [...(porNumero.get(Number(n)) || []), texto]);
	const contar = async (sql, texto) => {
		(await consultar(sql, { numeros }).catch(semTabela([]))).forEach((l) => somar(l.n, `${Number(l.qtd).toLocaleString('pt-BR')} ${texto}`));
	};
	await contar("SELECT LIG_ID_LOCACAO n, COUNT(*) qtd FROM locacao_parcelas WHERE LIG_ID_LOCACAO IN (:numeros) AND SITUACAO = 'F' GROUP BY LIG_ID_LOCACAO", 'parcela(s) faturada(s)');
	await contar("SELECT LIG_ID_LOCACAO n, COUNT(*) qtd FROM locacao_luvas WHERE LIG_ID_LOCACAO IN (:numeros) AND SITUACAO = 'F' GROUP BY LIG_ID_LOCACAO", 'parcela(s) de Res Sperata faturada(s)');
	await contar("SELECT LIG_ID_LOCACAO n, COUNT(*) qtd FROM locacao_extras WHERE LIG_ID_LOCACAO IN (:numeros) AND SITUACAO = 'F' GROUP BY LIG_ID_LOCACAO", 'extra(s) faturado(s)');
	await contar("SELECT LIG_ID_LOCACAO n, COUNT(*) qtd FROM mvto_locacoes WHERE LIG_ID_LOCACAO IN (:numeros) AND DEFINITIVO = 'S' GROUP BY LIG_ID_LOCACAO", 'lançamento(s) definitivo(s) nas ordens de aluguel');
	return porNumero;
}

const descrever = (r) => `locatário ${r.locatario_nome || r.locatario} (contrato ${r.numero}, empresa ${r.filial})`;

/** Exclui os contratos informados, tudo ou nada (409 com os que têm movimento). Devolve os registros excluídos. */
async function excluir(ids, { liberadas = null, usuario = 0 } = {}) {
	const lista = Array.isArray(ids) ? ids : String(ids || '').split(',');
	const numeros = [...new Set(lista.map(codigoReal).filter((c) => c > 0))];
	if (!numeros.length) throw new ErroLocacao('invalido', 'Informe os contratos a excluir.');

	const registros = (await Promise.all(numeros.map((c) => ler(c, liberadas)))).filter(Boolean);
	const encontrados = new Set(registros.map((r) => r.numero));
	const faltando = numeros.filter((c) => !encontrados.has(c));
	if (faltando.length) throw new ErroLocacao('nao_encontrado', `Contrato(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);

	const emUso = await usos(numeros);
	if (emUso.size) {
		const bloqueios = registros.filter((r) => emUso.has(r.numero))
			.map((r) => ({ codigo: r.codigo, numero: r.numero, nome: `Contrato ${r.numero} - ${r.locatario_nome || `locatário ${r.locatario}`}`, motivo: emUso.get(r.numero).join(', ') }));
		const texto = bloqueios.map((b) => `${b.nome}: ${b.motivo}`).join('; ');
		throw new ErroLocacao('em_uso', `Nenhum contrato foi excluído. Com movimento: ${texto}. Desmarque esses contratos e exclua os demais, ou cancele-os.`,
			{ mensagem: `Nenhum contrato foi excluído. Com movimento: ${texto}.`, bloqueios, bloqueados: bloqueios.map((b) => ({ ...b, usos: [b.motivo] })) });
	}

	await principal.transaction(async (transaction) => {
		for (const r of registros) {
			await registrarAuditoria(r.numero, usuario, 'Exclusão do contrato de locação (MaestriaTech).', transaction);
			// Libera os imóveis só se o contrato estava ativo (o inativo/cancelado já liberou; o imóvel pode estar em outra locação)
			if (r.ativo === 'S') await statusImoveis(r.imoveis, 0, r.numero, transaction);
		}
		for (const tabela of ['locacao_imoveis', 'locacao_parcelas', 'anexos_locacao', 'locacao_descontos', 'locacao_luvas', 'locacao_decimo',
			'locacao_contab_contas', 'locacao_extras', 'locacao_faturloja']) {
			await executar(`DELETE FROM ${tabela} WHERE LIG_ID_LOCACAO IN (:numeros)`, { numeros }, transaction).catch(semTabela(null));
		}
		await executar('DELETE FROM locacoes WHERE ID_LOCACAO IN (:numeros)', { numeros }, transaction);
	});
	return registros;
}

// ---------------------------------------------------------------- ações (Mais ações)

const FILHAS_SITUACAO = ['locacao_decimo', 'locacao_descontos', 'locacao_extras', 'locacao_faturloja', 'locacao_luvas', 'locacao_parcelas'];

function lerMotivo(motivo) {
	const texto = String(motivo || '').trim();
	if (!texto) throw invalido(['Informe o motivo.']);
	if (texto.length > 2000) throw invalido(['O motivo tem no máximo 2.000 caracteres.']);
	return texto;
}

/** Cancelar ou desativar (u_cancelarLocacao, opções 0 e 2). tipo: 'cancelar' | 'desativar'. Devolve { antes, depois }. */
async function encerrar(id, tipo, corpo, { liberadas = null, usuario = 0 } = {}) {
	const numeroLocacao = codigoReal(id);
	const antes = await lerOuFalhar(numeroLocacao, liberadas);
	const motivo = lerMotivo(corpo && corpo.motivo);
	const data = dataIso(corpo && corpo.data) || hoje();
	if (antes.cancelado === 'S') throw invalido([`O contrato ${antes.numero} já foi cancelado em ${br(antes.data_cancelamento)}.`]);
	if (tipo === 'desativar' && antes.ativo !== 'S') throw invalido([`O contrato ${antes.numero} já está inativo.`]);
	if (tipo === 'cancelar' && data < antes.vigencia_inicial) throw invalido(['A data do cancelamento não pode ser antes do início da vigência.']);
	await principal.transaction(async (transaction) => {
		for (const tabela of FILHAS_SITUACAO) {
			await executar(`UPDATE ${tabela} SET SITUACAO = 'C' WHERE LIG_ID_LOCACAO = :n AND SITUACAO <> 'F'`, { n: numeroLocacao }, transaction).catch(semTabela(null));
		}
		if (antes.ativo === 'S') await statusImoveis(antes.imoveis, 0, numeroLocacao, transaction);
		await registrarAuditoria(numeroLocacao, usuario, `${tipo === 'cancelar' ? 'Cancelamento' : 'Desativação'}. Motivo: ${motivo}`, transaction);
		if (tipo === 'cancelar') {
			await executar("UPDATE locacoes SET DATA_CANCELAMENTO = :data, ATIVO = 'False', DATA_ALTERACAO = :hoje WHERE ID_LOCACAO = :n", { data, hoje: hoje(), n: numeroLocacao }, transaction);
		} else {
			await executar("UPDATE locacoes SET ATIVO = 'False', DATA_ALTERACAO = :hoje WHERE ID_LOCACAO = :n", { hoje: hoje(), n: numeroLocacao }, transaction);
		}
	});
	return { antes, depois: await lerOuFalhar(numeroLocacao) };
}

/** Ativar (u_cancelarLocacao, opção 1). Devolve { antes, depois }. */
async function ativar(id, corpo, { liberadas = null, usuario = 0 } = {}) {
	const numeroLocacao = codigoReal(id);
	const antes = await lerOuFalhar(numeroLocacao, liberadas);
	const motivo = lerMotivo(corpo && corpo.motivo);
	const problemas = [];
	if (antes.cancelado === 'S') problemas.push(`O contrato ${antes.numero} foi cancelado em ${br(antes.data_cancelamento)} e não pode ser ativado.`);
	else if (antes.ativo === 'S') problemas.push(`O contrato ${antes.numero} já está ativo.`);
	for (const i of antes.imoveis) {
		const outra = await outraLocacaoAtiva(i.imovel, i.tipo_imovel, antes.vigencia_inicial, antes.vigencia_final, numeroLocacao);
		if (outra) problemas.push(`O imóvel ${i.nome || i.imovel} está na locação ativa ${outra.numero}${outra.fim ? `, com vigência final em ${br(outra.fim)}` : ''}.`);
	}
	if (problemas.length) throw invalido(problemas);
	await principal.transaction(async (transaction) => {
		// Só a última versão de cada parcela/13º volta a em aberto (as canceladas de recálculos antigos continuam canceladas)
		await executar(`UPDATE locacao_parcelas p JOIN (SELECT MAX(ID_CONTROLE) id FROM locacao_parcelas WHERE LIG_ID_LOCACAO = :n
			GROUP BY LIG_ID_IMOVEL, TIPO_IMOVEL, PARCELA HAVING SUM(SITUACAO <> 'C') = 0) x ON x.id = p.ID_CONTROLE SET p.SITUACAO = 'A'`, { n: numeroLocacao }, transaction);
		await executar(`UPDATE locacao_decimo d JOIN (SELECT MAX(ID_CONTROLE) id FROM locacao_decimo WHERE LIG_ID_LOCACAO = :n
			GROUP BY LIG_ID_IMOVEL, TIPO_IMOVEL, PARCELA HAVING SUM(SITUACAO <> 'C') = 0) x ON x.id = d.ID_CONTROLE SET d.SITUACAO = 'A'`, { n: numeroLocacao }, transaction);
		for (const tabela of ['locacao_descontos', 'locacao_extras', 'locacao_faturloja', 'locacao_luvas']) {
			await executar(`UPDATE ${tabela} SET SITUACAO = 'A' WHERE LIG_ID_LOCACAO = :n AND SITUACAO = 'C'`, { n: numeroLocacao }, transaction).catch(semTabela(null));
		}
		await statusImoveis(antes.imoveis, 1, numeroLocacao, transaction);
		await registrarAuditoria(numeroLocacao, usuario, `Ativação. Motivo: ${motivo}`, transaction);
		await executar("UPDATE locacoes SET ATIVO = 'True', DATA_ALTERACAO = :hoje WHERE ID_LOCACAO = :n", { hoje: hoje(), n: numeroLocacao }, transaction);
	});
	return { antes, depois: await lerOuFalhar(numeroLocacao) };
}

/**
 * Duplicar (u_duplicarLocacao): contrato novo, ativo, com os dados do de origem, os imóveis e (opcional) os anexos,
 * sem parcelas (são calculadas ao alterar o contrato novo); o de origem recebe a data da duplicação.
 * corpo: { vigencia_inicial, vigencia_final?, duracao? (padrão: a do contrato de origem), copiar_anexos? (S/N) }. Devolve { origem, registro }.
 */
async function duplicar(id, corpo, { liberadas = null, usuario = 0 } = {}) {
	const numeroOrigem = codigoReal(id);
	const origem = await lerOuFalhar(numeroOrigem, liberadas);
	const problemas = [];
	if (origem.cancelado === 'S') problemas.push(`O contrato ${origem.numero} está cancelado e não pode ser duplicado.`);
	const ini = dataIso(corpo && corpo.vigencia_inicial);
	// Sem duração informada vale a do contrato de origem (antes eram sempre 2 anos)
	const duracao = parseInt(corpo && corpo.duracao, 10) || Number(origem.duracao) || 1;
	let fim = dataIso(corpo && corpo.vigencia_final);
	if (!ini) problemas.push('Informe a data inicial da vigência do contrato novo.');
	if (duracao < 1 || duracao > 99) problemas.push('Duração: informe a quantidade de anos (de 1 a 99).');
	if (ini && !fim) fim = calculo.somarDias(calculo.somarMeses(ini, 12 * duracao), -1);
	if (ini && fim && fim < ini) problemas.push('A data final da vigência deve ser igual ou depois da data inicial.');
	if (!origem.imoveis.length) problemas.push('O contrato de origem não tem imóveis.');
	if (ini && fim) {
		for (const i of origem.imoveis) {
			const outra = await outraLocacaoAtiva(i.imovel, i.tipo_imovel, ini, fim, numeroOrigem);
			if (outra) problemas.push(`O imóvel ${i.nome || i.imovel} está na locação ativa ${outra.numero}${outra.fim ? `, com vigência final em ${br(outra.fim)}` : ''}.`);
		}
	}
	if (problemas.length) throw invalido(problemas);
	const copiarAnexos = sn(corpo && corpo.copiar_anexos) === 'S';
	const novo = await principal.transaction(async (transaction) => {
		const [n] = await principal.query(`INSERT INTO locacoes (ATIVO, SITUACAO, DATA_CADASTRO, DATA_ALTERACAO, DATA_VIGENCIA_INICIAL, DATA_VIGENCIA_FINAL, DIA_FECHAMENTO, DIA_VENCIMENTO,
			LIG_ID_INDICE_FINANCEIRO, DURACAO_CONTRATO, LIG_ID_FIADOR1, LIG_ID_FIADOR2, LIG_ID_FILIAL, LIG_ID_FORMA_PAGAMENTO, LIG_ID_LOCATARIO, LIG_ID_REPRESENTANTE,
			LIG_ID_TIPO_RECEBIMENTO, LIG_ID_RELATORIO, QTDE_PARCELAS, PERC_FATUR, TOTAL_LOCACAO, VALOR_MINIMO_FATUR, VALOR_RES_SPERATA, BENS_GARANTIAS_FIADOR1,
			BENS_GARANTIAS_FIADOR2, CALCULAR_13_SALARIO, FATUR_LOJA_DECIMO, CALCULAR_IRRF, AGRUPAR_BOLETO, VALOR_MULTA)
			SELECT 'True', 'A', :hoje, :hoje, :ini, :fim, DIA_FECHAMENTO, DIA_VENCIMENTO, LIG_ID_INDICE_FINANCEIRO, :duracao, LIG_ID_FIADOR1, LIG_ID_FIADOR2,
			LIG_ID_FILIAL, LIG_ID_FORMA_PAGAMENTO, LIG_ID_LOCATARIO, LIG_ID_REPRESENTANTE, LIG_ID_TIPO_RECEBIMENTO, LIG_ID_RELATORIO, QTDE_PARCELAS, PERC_FATUR,
			TOTAL_LOCACAO, VALOR_MINIMO_FATUR, 0, BENS_GARANTIAS_FIADOR1, BENS_GARANTIAS_FIADOR2, CALCULAR_13_SALARIO, FATUR_LOJA_DECIMO, CALCULAR_IRRF,
			AGRUPAR_BOLETO, VALOR_MULTA FROM locacoes WHERE ID_LOCACAO = :origem`, {
			replacements: { hoje: hoje(), ini, fim, duracao, origem: numeroOrigem }, type: QueryTypes.INSERT, transaction,
		});
		const numeroNovo = Number(n) || 0;
		if (!numeroNovo) throw new Error('O banco não devolveu o número da locação.');
		await executar(`INSERT INTO locacao_imoveis (LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, VALOR_LOCACAO, MENSAL_ANUAL, VALOR_ULTIMO_REAJUSTE, DATA_ULTIMO_REAJUSTE, LIG_ID_REAJUSTE)
			SELECT :novo, LIG_ID_IMOVEL, TIPO_IMOVEL, VALOR_LOCACAO, MENSAL_ANUAL, VALOR_ULTIMO_REAJUSTE, :hoje, LIG_ID_REAJUSTE FROM locacao_imoveis WHERE LIG_ID_LOCACAO = :origem`,
		{ novo: numeroNovo, origem: numeroOrigem, hoje: hoje() }, transaction);
		if (copiarAnexos) {
			await executar(`INSERT INTO anexos_locacao (LIG_ID_LOCACAO, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, DATA_CADASTRO, DATA_ALTERACAO)
				SELECT :novo, DESCRICAO, TIPO_ARQUIVO, BLOB_ANEXO, :hoje, :hoje FROM anexos_locacao WHERE LIG_ID_LOCACAO = :origem`, { novo: numeroNovo, origem: numeroOrigem, hoje: hoje() }, transaction);
		}
		await statusImoveis(origem.imoveis, 1, numeroNovo, transaction);
		await executar('UPDATE locacoes SET DATA_DUPLICACAO = :hoje WHERE ID_LOCACAO = :origem', { hoje: hoje(), origem: numeroOrigem }, transaction);
		await registrarAuditoria(numeroOrigem, usuario, `Contrato duplicado no contrato ${numeroNovo} (MaestriaTech).`, transaction);
		await registrarAuditoria(numeroNovo, usuario, `Contrato criado pela duplicação do contrato ${numeroOrigem} (MaestriaTech).`, transaction);
		return numeroNovo;
	});
	return { origem, registro: await lerOuFalhar(novo) };
}

// ---------------------------------------------------------------- consultas auxiliares

/** Histórico de observações do contrato (locacao_auditoria). */
async function observacoes(id, liberadas = null) {
	const numeroLocacao = codigoReal(id);
	await lerOuFalhar(numeroLocacao, liberadas);
	const linhas = await consultar(`SELECT x.ID_AUDITORIA codigo, ${dataSql('x.DATA_REGISTRO')} data, TIME_FORMAT(x.HORA_REGISTRO, '%H:%i') hora,
		IF(x.TIPO_REGISTRO = 'M', 'Manual', 'Automático') tipo, x.MENSAGEM mensagem, x.LIG_ID_USUARIO usuario, TRIM(v.APELIDO) usuario_nome
		FROM locacao_auditoria x LEFT JOIN ${filtros.publico()}.cad_vend v ON v.CODIGO = x.LIG_ID_USUARIO
		WHERE x.LIG_ID_LOCACAO = :n ORDER BY x.DATA_REGISTRO DESC, x.HORA_REGISTRO DESC, x.ID_AUDITORIA DESC`, { n: numeroLocacao });
	// O texto manual gravado pelo desktop está em RTF: a tela recebe o texto simples (como o Histórico de locações)
	return linhas.map((l) => ({ ...l, mensagem: rtfParaTexto(l.mensagem || '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim(), usuario_nome: l.usuario_nome || '' }));
}

/** Registrar observação manual no histórico do contrato. */
async function registrarObservacao(id, texto, { liberadas = null, usuario = 0 } = {}) {
	const numeroLocacao = codigoReal(id);
	const r = await lerOuFalhar(numeroLocacao, liberadas);
	const mensagem = String((texto && typeof texto === 'object' ? texto.observacao || texto.texto : texto) || '').trim();
	if (!mensagem) throw invalido(['Escreva a observação.']);
	if (mensagem.length > 5000) throw invalido(['A observação tem no máximo 5.000 caracteres.']);
	await registrarAuditoria(numeroLocacao, usuario, mensagem, undefined, 'M');
	return r;
}

/** Todas as parcelas do contrato (inclusive as canceladas). */
async function parcelasDe(id, liberadas = null) {
	const numeroLocacao = codigoReal(id);
	await lerOuFalhar(numeroLocacao, liberadas);
	const linhas = await consultar(`${SELECT_PARCELAS} WHERE LIG_ID_LOCACAO = :n ORDER BY PARCELA, LIG_ID_IMOVEL, ID_CONTROLE`, { n: numeroLocacao });
	const nomes = await dadosImoveis(linhas);
	return linhas.map((p) => lerParcela(p, nomes));
}

/** 13º do contrato (inclusive os cancelados). */
async function decimosDe(id, liberadas = null) {
	const numeroLocacao = codigoReal(id);
	await lerOuFalhar(numeroLocacao, liberadas);
	const linhas = await consultar(`SELECT ID_CONTROLE controle, PARCELA parcela, LIG_ID_IMOVEL imovel, TIPO_IMOVEL tipo_imovel, VALOR valor,
		${dataSql('VENCIMENTO')} vencimento, ${dataSql('DATA_INICIAL_PERIODO')} inicio, ${dataSql('DATA_FINAL_PERIODO')} fim, SITUACAO situacao, LIG_ID_ORDEM ordem
		FROM locacao_decimo WHERE LIG_ID_LOCACAO = :n ORDER BY PARCELA, LIG_ID_IMOVEL`, { n: numeroLocacao });
	const nomes = await dadosImoveis(linhas);
	return linhas.map((d) => ({
		...d, controle: Number(d.controle), parcela: Number(d.parcela), imovel: Number(d.imovel), tipo_imovel: tipoImovel(d.tipo_imovel),
		imovel_nome: (nomes.get(`${tipoImovel(d.tipo_imovel)}|${d.imovel}`) || {}).nome || '', valor: Number(d.valor) || 0,
		situacao_nome: SITUACOES_PARCELA[d.situacao] || d.situacao, ordem: Number(d.ordem) || 0,
	}));
}

/** Histórico de reajustes dos imóveis do contrato (mvto_reajustes, como u_pesquisaReajusteImovel). */
async function reajustes(id, liberadas = null) {
	const numeroLocacao = codigoReal(id);
	const r = await lerOuFalhar(numeroLocacao, liberadas);
	if (!r.imoveis.length) return [];
	const condicao = r.imoveis.map((i, n) => `(M.LIG_ID_IMOVEL = :i${n} AND M.TIPO_IMOVEL = :t${n})`).join(' OR ');
	const valores = {};
	r.imoveis.forEach((i, n) => { valores[`i${n}`] = i.imovel; valores[`t${n}`] = i.tipo_imovel; });
	const linhas = await consultar(`SELECT M.ID_CONTROLE controle, M.LIG_ID_REAJUSTE reajuste, M.LIG_ID_IMOVEL imovel, M.TIPO_IMOVEL tipo_imovel, M.LIG_ID_LOCACAO locacao,
		M.VALOR_ANTERIOR valor_anterior, M.VALOR_REAJUSTADO valor_reajustado, ${dataSql('M.DATA_CALCULO')} data_calculo, IF(M.DEFINITIVO = 'S', 'S', 'N') definitivo,
		R.VALOR_INDICE valor_indice, R.OBSERVACAO observacao, R.MES_REAJUSTE mes, R.ANO_REAJUSTE ano,
		(SELECT TRIM(i.DESCRICAO) FROM ${filtros.financeiro()}.indice_financeiro i WHERE i.ID = R.LIG_ID_INDICE_FINANCEIRO) indice_nome
		FROM mvto_reajustes M LEFT JOIN reajuste_aluguel R ON R.ID_REAJUSTE = M.LIG_ID_REAJUSTE
		WHERE ${condicao} ORDER BY M.DATA_CALCULO DESC, M.ID_CONTROLE DESC`, valores).catch(semTabela([]));
	const nomes = new Map(r.imoveis.map((i) => [`${i.tipo_imovel}|${i.imovel}`, i.nome]));
	return linhas.map((l) => {
		const anterior = Number(l.valor_anterior) || 0;
		const novo = Number(l.valor_reajustado) || 0;
		return {
			...l, controle: Number(l.controle), reajuste: Number(l.reajuste) || 0, imovel: Number(l.imovel), tipo_imovel: tipoImovel(l.tipo_imovel),
			imovel_nome: nomes.get(`${tipoImovel(l.tipo_imovel)}|${l.imovel}`) || '', locacao: Number(l.locacao) || 0,
			data: l.data_calculo, valor_anterior: anterior, valor_reajustado: novo, valor_novo: novo,
			percentual: anterior > 0 ? arred(((novo - anterior) / anterior) * 100) : null,
			valor_indice: l.valor_indice === null ? null : Number(l.valor_indice), indice_nome: l.indice_nome || '', observacao: l.observacao || '',
		};
	});
}

/** Conteúdo de um anexo (para abrir/baixar). */
async function anexo(id, anexoId, liberadas = null) {
	const numeroLocacao = codigoReal(id);
	await lerOuFalhar(numeroLocacao, liberadas);
	const [x] = await consultar('SELECT DESCRICAO descricao, UPPER(TIPO_ARQUIVO) tipo, BLOB_ANEXO conteudo FROM anexos_locacao WHERE ID_ANEXO = :anexo AND LIG_ID_LOCACAO = :n',
		{ anexo: parseInt(anexoId, 10) || 0, n: numeroLocacao });
	if (!x || !x.conteudo) throw new ErroLocacao('nao_encontrado', 'Anexo não encontrado.');
	return { descricao: x.descricao || 'anexo', tipo: x.tipo || '', mime: TIPOS_ANEXO[x.tipo] || 'application/octet-stream', conteudo: x.conteudo };
}

/** Resumo para a prévia da listagem. permissoes: { observacoes } (true = pode ver). */
async function resumo(id, liberadas, permissoes = {}) {
	const numeroLocacao = codigoReal(id);
	const r = await lerOuFalhar(numeroLocacao, liberadas);
	const [[contato], obs] = await Promise.all([
		consultar(`SELECT * FROM ${filtros.publico()}.cad_clie WHERE CODIGO = :c`, { c: r.locatario }),
		permissoes.observacoes ? observacoes(r.codigo, liberadas).then((l) => l.slice(0, 3)) : Promise.resolve(null),
	]);
	// Valores de preenchimento (telefones "(  )    -" ou "(00)0000-0000") ficam vazios
	const util = (v) => { const t = String(v || '').trim(); return t && /[1-9A-Za-z@]/.test(t) ? t : ''; };
	const campo = (...nomes) => { for (const n of nomes) if (contato && util(contato[n])) return util(contato[n]); return ''; };
	const soma = (lista) => arred(lista.reduce((t, p) => t + p.valor, 0));
	const abertas = r.parcelas.filter((p) => p.situacao === 'A');
	const faturadas = r.parcelas.filter((p) => p.situacao === 'F');
	const vencidas = abertas.filter((p) => p.vencimento && p.vencimento < hoje());
	const ordenar = (a, b) => (a.vencimento < b.vencimento ? -1 : a.vencimento > b.vencimento ? 1 : 0);
	const proxima = abertas.filter((p) => p.vencimento && p.vencimento >= hoje()).sort(ordenar);
	const proximaData = proxima[0] ? proxima[0].vencimento : null;
	const ultimaFaturada = [...faturadas].filter((p) => p.vencimento).sort(ordenar).pop();
	const { anexos, parcelas, decimos, ...resto } = r;
	return {
		...resto,
		qtd_anexos: anexos.length,
		locatario_telefone: campo('FONE', 'FONE1', 'TELEFONE', 'TELEFONE1'),
		locatario_celular: campo('CELULAR'),
		locatario_email: campo('EMAIL'),
		locatario_cidade: campo('CIDADE'),
		locatario_uf: campo('ESTADO', 'UF'),
		parcelas: {
			abertas: abertas.length,
			valor_aberto: soma(abertas),
			faturadas: faturadas.length,
			valor_faturado: soma(faturadas),
			vencidas: vencidas.length,
			valor_vencido: soma(vencidas),
			ultima_faturada: ultimaFaturada ? { parcela: ultimaFaturada.parcela, vencimento: ultimaFaturada.vencimento, valor: ultimaFaturada.valor } : null,
			proxima: proximaData ? { vencimento: proximaData, valor: soma(proxima.filter((p) => p.vencimento === proximaData)) } : null,
		},
		decimos_abertos: decimos.filter((d) => d.situacao === 'A').length,
		observacoes: permissoes.observacoes ? { ultimas: obs } : { bloqueado: true },
	};
}

/** Opções do formulário: empresas liberadas, empresa sugerida, índices, modelos de relatório, tipos de recebimento e formas de pagamento. */
async function opcoes(empresas, filialDoLogin) {
	const padrao = empresas.some((e) => e.filial === Number(filialDoLogin)) ? Number(filialDoLogin) : (empresas[0] ? empresas[0].filial : null);
	const [indices, relatorios, tipos, formas] = await Promise.all([
		consultar(`SELECT ID id, TRIM(DESCRICAO) descricao FROM ${filtros.financeiro()}.indice_financeiro WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`).catch(semTabela([])),
		consultar(`SELECT DISTINCT R.ID_RELATORIO id, TRIM(R.DESCRICAO) descricao FROM ${filtros.publico()}.relatorio R
			JOIN ${filtros.publico()}.relatorio_formularios RF ON RF.ID_RELATORIO = R.ID_RELATORIO
			JOIN ${filtros.publico()}.formularios F ON F.ID = RF.ID_FORMULARIO
			WHERE F.FORMULARIO LIKE '%ConsultaLocacoes%' ORDER BY R.ID_RELATORIO`).catch(semTabela([])),
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${filtros.financeiro()}.tip_rece WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY NOME`).catch(semTabela([])),
		consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${filtros.publico()}.cad_fpgt WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`).catch(semTabela([])),
	]);
	return {
		empresas,
		padrao,
		// Cada item com os dois nomes (id/codigo e descricao/nome), como a tela lê
		indices: indices.map((i) => ({ id: Number(i.id), codigo: Number(i.id), descricao: i.descricao || '', nome: i.descricao || '' })),
		relatorios: relatorios.map((i) => ({ id: Number(i.id), codigo: Number(i.id), descricao: i.descricao || '', nome: i.descricao || '' })),
		tipos_recebimento: tipos.map((t) => ({ codigo: Number(t.codigo), id: Number(t.codigo), nome: t.nome || '', descricao: t.nome || '' })),
		formas_pagamento: formas.map((f) => ({ codigo: Number(f.codigo), id: Number(f.codigo), descricao: f.descricao || '', nome: f.descricao || '' })),
	};
}

/** Dados do imóvel escolhido no formulário (identificação, valor sugerido e locação ativa que conflita). */
async function dadosDoImovel(imovelId, { locacaoAtual = 0, inicio = '', fim = '' } = {}) {
	const codigo = parseInt(imovelId, 10) || 0;
	const nomes = await dadosImoveis([{ imovel: codigo, tipo_imovel: 'B' }]);
	const im = nomes.get(`B|${codigo}`);
	if (!im) throw new ErroLocacao('nao_encontrado', `Imóvel ${codigo} não encontrado.`);
	const ini = dataIso(inicio);
	const fi = dataIso(fim);
	const outra = ini && fi ? await outraLocacaoAtiva(codigo, 'B', ini, fi, codigoReal(locacaoAtual)) : null;
	return { imovel: codigo, tipo_imovel: 'B', ...im, locacao_ativa: outra };
}

module.exports = {
	ErroLocacao, TIPOS_ANEXO, SITUACOES_PARCELA, ler: lerOuFalhar, listar, lerDados, validar, montarParcelas, calcularParcelas, incluir, alterar,
	usos, excluir, encerrar, ativar, duplicar, observacoes, registrarObservacao, parcelasDe, decimosDe, reajustes, anexo, resumo, opcoes,
	dadosDoImovel, descrever, codigoReal,
};
