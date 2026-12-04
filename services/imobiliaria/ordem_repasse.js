const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/ordem_repasse_filtros');

/*
 * Imobiliária > Ordens de Faturamento > Repasse (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaOrdensContratoAdm.pas,
 * forms_cadastro/u_cadastroOrdensContratoAdm.pas e data_module/u_dm_ordensRepasse.pas): regras, sem HTTP. Listagem,
 * cadastro (com o "Filtrar"), exclusão e consultas. Faturamento (ordem_repasse_faturamento.js), estornos, NFS-e e os ajustes
 * do menu do desktop (ordem_repasse_acoes.js) ficam em serviços próprios.
 *   - a ordem fica em principal.ordens_contrato_adm; os proprietários do filtro em ordens_contrato_adm_filtro (chave
 *     estrangeira para a ordem e chave única ordem + proprietário);
 *   - nove tipos de item, cada um com a opção da ordem que o liga (TIPOS). Recebidos, aluguel garantido, 13º e 13º de
 *     todos são ligações título x movimento (locacao_ct_receb.LIG_ID_ORDEM_CONTRATO_ADM; o movimento da ligação também
 *     recebe a ordem em mvto_locacoes.LIG_ID_ORDEM_ADM); repasse de extras, faturamento de loja, Res Sperata e
 *     cancelados são movimentos (mvto_locacoes.LIG_ID_ORDEM_ADM); extras do proprietário em contrato_adm_extras.
 *     "Sem ordem" é 0 ou NULL;
 *   - o "Filtrar" segue o btnFiltrarClick do desktop (condições de cada tipo em CONDICOES); diferenças de propósito:
 *     título já repassado em definitivo bloqueia só o proprietário daquele repasse (o desktop bloqueava o título para
 *     todos os coproprietários); o Res Sperata da própria ordem continua na alteração; o faturamento de loja trazido
 *     pelo aluguel garantido precisa estar livre (sem outra ordem);
 *   - a gravação refaz o filtro no servidor e recusa item que não esteja nele; liga cada item só se ainda estiver livre
 *     (dois usuários gravando o mesmo item: o segundo recebe 409 e nada é gravado); tudo numa transação;
 *   - ordem em prévia (P) com os itens mudados: o movimento e as pré-notas da prévia (não definitivos e sem nota) são
 *     apagados e a ordem volta a "Em aberto"; faturada (F) ou cancelada (C) não é alterada (409);
 *   - exclusão tudo ou nada: faturada, com movimento definitivo, pré-nota com nota ou título a pagar responde 409.
 * A empresa da ordem é O.LIG_ID_FILIAL: ordens de empresas não liberadas ao usuário não aparecem e respondem "não
 * encontrada". `filtroFilial` é o trecho de filiais.condicao(req, 'O.LIG_ID_FILIAL').
 */

class ErroOrdem extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'em_uso' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const SQL = filtros.SQL;
const dataSql = filtros.dataSql;
const publico = filtros.publico;
const financeiro = filtros.financeiro;

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const codificar = (c) => helper.verificarCodificarPk(Number(c));
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const dataIso = (v) => {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const [a, m, d] = t.split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d));
	return data.getUTCMonth() === m - 1 && data.getUTCDate() === d && a >= 1900 && a <= 2200 ? t : '';
};
/** Último dia do mês da data (AAAA-MM-DD). */
const fimDoMes = (iso) => {
	const [a, m] = iso.split('-').map(Number);
	return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sn = (v) => (v === true || ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase()) ? 'S' : 'N');
const inteiro = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : 0; };
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((n) => n > 0))];
const invalido = (problemas) => new ErroOrdem('invalido', problemas.join(' '), { erros: problemas });
const SEM_DATA = '0000-00-00';
const dataBoa = (expr) => `(${expr} IS NOT NULL AND ${expr} > '1900-01-01')`;

// ---------------------------------------------------------------- tipos de item

/*
 * Os nove tipos de item, na ordem das abas do cadastro do desktop. `opcao`: campo da ordem (corpo e resposta) que liga
 * o tipo; `coluna`: coluna em ordens_contrato_adm; `base`: 'lr' (ligação título x movimento, id "título-movimento"),
 * 'mvto' (movimento, id = ID_CONTROLE) ou 'extra' (contrato_adm_extras, id = ID_CONTROLE).
 */
const TIPOS = {
	recebidos: { rotulo: 'Títulos recebidos', opcao: 'considerar_titulos', coluna: 'CONSIDERAR_TITULOS', base: 'lr' },
	garantidos: { rotulo: 'Aluguel garantido', opcao: 'considerar_aluguel_garantido', coluna: 'CONSIDERAR_ALUGUEL_GARANTIDO', base: 'lr' },
	decimos: { rotulo: '13º recebido (garantidos)', opcao: 'decimo_terceiro', coluna: 'DECIMO_TERCEIRO', base: 'lr' },
	decimo_todos: { rotulo: '13º de todos (não garantidos)', opcao: 'decimo_todos', coluna: 'DECIMO_TODOS', base: 'lr' },
	extras: { rotulo: 'Lançamentos extras do proprietário', opcao: 'considerar_extras', coluna: 'CONSIDERAR_EXTRAS', base: 'extra' },
	repasse_extras: { rotulo: 'Repasse de extras', opcao: 'repassar_extras', coluna: 'REPASSAR_EXTRAS', base: 'mvto' },
	faturloja: { rotulo: 'Repasse do faturamento de loja', opcao: 'repassar_faturloja', coluna: 'REPASSAR_FATURLOJA', base: 'mvto' },
	luvas: { rotulo: 'Repasse de Res Sperata', opcao: 'repassar_luvas', coluna: 'REPASSAR_LUVAS', base: 'mvto' },
	cancelados: { rotulo: 'Repasse de parcelas canceladas', opcao: 'repassar_cancelados', coluna: 'REPASSAR_CANCELADOS', base: 'mvto' },
};
const CHAVES_TIPOS = Object.keys(TIPOS);
const SITUACOES_ITEM = { A: 'Em aberto', P: 'Prévia', F: 'Repassado', C: 'Cancelado' };

const imovelNome = (a) => `TRIM(IF(${a}.TIPO_IMOVEL = 'S', SU.IDENTIFICACAO, BO.NUMERO))`;
const joinsImovel = (a) => `LEFT JOIN boxes BO ON BO.ID_BOX = ${a}.LIG_ID_IMOVEL AND ${a}.TIPO_IMOVEL <> 'S'
	LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = ${a}.LIG_ID_IMOVEL AND ${a}.TIPO_IMOVEL = 'S'
	LEFT JOIN box_tipoadmin T ON T.ID_TIPO = IF(${a}.TIPO_IMOVEL = 'S', SU.LIG_ID_TIPOADMIN, BO.LIG_ID_TIPOADMIN)`;
// Saldo a receber do movimento (títulos ainda não pagos)
const SALDO = () => `(SELECT SUM(y.VALOR) FROM locacao_ct_receb x JOIN ${financeiro()}.ct_receb y ON y.CODIGO = x.LIG_CODIGO_CT_RECEB
	WHERE x.LIG_ID_MVTO_LOCA = M.ID_CONTROLE AND COALESCE(y.VALOR_PAGO, 0) = 0)`;
const TITULO_LR = 'IF(LR.LIG_CODIGO_CT_RECEB IS NULL OR LR.LIG_CODIGO_CT_RECEB = 0, M.LIG_CODIGO_CT_RECEB, LR.LIG_CODIGO_CT_RECEB)';

/** SELECT das ligações título x movimento (recebidos, garantidos, 13º, 13º de todos), sem o WHERE. */
const selectLR = () => `SELECT LR.ID_LIGACAO ligacao, ${TITULO_LR} titulo, LR.LIG_ID_MVTO_LOCA mvto, LR.LIG_ID_ORDEM_LOCACAO ordem_locacao,
	COALESCE(LR.SITUACAO_REPASSE, 'A') situacao, COALESCE(LR.LIG_ID_ORDEM_CONTRATO_ADM, 0) ordem_adm, R.FILIAL filial, TRIM(R.DOCUMENTO) documento,
	${dataSql('R.VENCIMENTO')} vencimento, ${dataSql('R.DATA_PGTO')} data_pgto, COALESCE(R.VALOR_PAGO, 0) valor_pago, R.PARCIAL parcial,
	M.VALOR valor, M.VALOR_ALUGUEL valor_aluguel, M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel, M.TIPO_IMOVEL tipo_imovel, ${imovelNome('M')} imovel_nome,
	M.PARCELA parcela, M.DECIMO decimo, M.LIG_ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia,
	TRIM(M.OBSERVACAO) observacao, ${SALDO()} saldo_receber,
	EXISTS (SELECT 1 FROM contrato_adm g WHERE g.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND g.TIPO_IMOVEL = M.TIPO_IMOVEL AND g.ALUGUEL_GARANTIDO = 'S') garantido
	FROM locacao_ct_receb LR
	JOIN mvto_locacoes M ON M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA AND M.TIPO_LANCAMENTO = 'P'
	JOIN ${financeiro()}.ct_receb R ON R.CODIGO = ${TITULO_LR}
	${joinsImovel('M')}
	LEFT JOIN contrato_adm A ON A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND A.TIPO_IMOVEL = M.TIPO_IMOVEL
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO`;

/** SELECT dos movimentos (repasse de extras, faturamento de loja, Res Sperata e cancelados), sem o WHERE. */
const selectM = () => `SELECT M.ID_CONTROLE mvto, COALESCE(${TITULO_LR}, 0) titulo, M.LIG_ID_ORDEM ordem_locacao, M.TIPO_LANCAMENTO tipo_lancamento,
	COALESCE(M.SITUACAO_REPASSE, 'A') situacao, COALESCE(M.LIG_ID_ORDEM_ADM, 0) ordem_adm, A.LIG_ID_FILIAL filial, TRIM(R.DOCUMENTO) documento,
	${dataSql('R.VENCIMENTO')} vencimento, ${dataSql('R.DATA_PGTO')} data_pgto, COALESCE(R.VALOR_PAGO, 0) valor_pago, R.VALOR valor_titulo,
	M.VALOR valor, M.VALOR_ALUGUEL valor_aluguel, M.PERC_TAXA_ADM perc_taxa_adm, M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel, M.TIPO_IMOVEL tipo_imovel,
	${imovelNome('M')} imovel_nome, M.PARCELA parcela, M.EXERCICIO exercicio, M.COMPETENCIA competencia, M.LIG_ID_PROPRIETARIO proprietario,
	TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia, L.LIG_ID_LOCATARIO locatario, TRIM(C.NOME) locatario_nome,
	TRIM(M.OBSERVACAO) observacao, TRIM(R.HISTORICO) historico
	FROM mvto_locacoes M
	JOIN contrato_adm A ON A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND A.TIPO_IMOVEL = M.TIPO_IMOVEL
	JOIN locacoes L ON L.ID_LOCACAO = M.LIG_ID_LOCACAO
	LEFT JOIN locacao_ct_receb LR ON LR.LIG_ID_MVTO_LOCA = M.ID_CONTROLE
	${joinsImovel('M')}
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
	LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = L.LIG_ID_LOCATARIO
	LEFT JOIN ${financeiro()}.ct_receb R ON R.CODIGO = ${TITULO_LR}`;

/** SELECT dos lançamentos extras do proprietário, sem o WHERE. */
const selectExtras = () => `SELECT E.ID_CONTROLE id, COALESCE(E.LIG_ID_ORDEM_ADM, 0) ordem_adm, E.LIG_ID_PROPRIETARIO proprietario, E.LIG_ID_SERVICO servico,
	TRIM(S.APLICACAO) servico_nome, E.LIG_ID_IMOVEL imovel, E.TIPO_IMOVEL tipo_imovel, ${imovelNome('E')} imovel_nome, ${dataSql('E.DATA_REFER')} data_refer,
	E.VALOR_EXTRA valor, TRIM(E.OBSERVACAO) observacao, E.SITUACAO situacao, IF(E.DEB_CRE = 'D', 'D', 'C') deb_cre, A.LIG_ID_FILIAL filial,
	E.LIG_ID_CONTRATO contrato, TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia
	FROM contrato_adm_extras E
	JOIN contrato_adm A ON A.ID_CONTRATO = E.LIG_ID_CONTRATO
	LEFT JOIN boxes BO ON BO.ID_BOX = E.LIG_ID_IMOVEL AND E.TIPO_IMOVEL <> 'S'
	LEFT JOIN box_subbox SU ON SU.ID_SUBBOX = E.LIG_ID_IMOVEL AND E.TIPO_IMOVEL = 'S'
	LEFT JOIN ${publico()}.cad_serv S ON S.CODIGO = E.LIG_ID_SERVICO
	LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = E.LIG_ID_PROPRIETARIO`;

const n = (v) => Number(v) || 0;
const idLR = (titulo, mvto) => `${n(titulo)}-${n(mvto)}`;

function normalizar(chave, i) {
	const base = TIPOS[chave].base;
	const comum = {
		situacao: i.situacao || 'A', situacao_nome: SITUACOES_ITEM[i.situacao] || i.situacao || '', ordem_adm: n(i.ordem_adm),
		filial: n(i.filial), proprietario: n(i.proprietario), proprietario_nome: i.proprietario_nome || '', proprietario_fantasia: i.proprietario_fantasia || '',
		imovel: n(i.imovel), tipo_imovel: i.tipo_imovel === 'S' ? 'S' : 'B', imovel_nome: i.imovel_nome || '', valor: centavos(i.valor), observacao: i.observacao || '',
	};
	if (base === 'extra') {
		return { ...comum, id: String(n(i.id)), servico: n(i.servico), servico_nome: i.servico_nome || '', data_refer: i.data_refer || '',
			deb_cre: i.deb_cre === 'D' ? 'D' : 'C', contrato: n(i.contrato), situacao_nome: SITUACOES_ITEM[i.situacao] || i.situacao || '' };
	}
	const titulo = {
		titulo: n(i.titulo), mvto: n(i.mvto), ordem_locacao: n(i.ordem_locacao), documento: i.documento || '', vencimento: i.vencimento || '',
		data_pgto: i.data_pgto || '', valor_pago: centavos(i.valor_pago), locacao: n(i.locacao), parcela: n(i.parcela),
	};
	if (base === 'lr') {
		return { ...comum, ...titulo, id: idLR(i.titulo, i.mvto), decimo: i.decimo === 'S' ? 'S' : 'N', garantido: Number(i.garantido) ? 'S' : 'N',
			saldo_receber: centavos(i.saldo_receber), valor_aluguel: centavos(i.valor_aluguel) };
	}
	return {
		...comum, ...titulo, id: String(n(i.mvto)), tipo_lancamento: i.tipo_lancamento || '', perc_taxa_adm: Number(i.perc_taxa_adm) || 0,
		locatario: n(i.locatario), locatario_nome: i.locatario_nome || '', historico: i.historico || '',
		// Cancelados: o valor do repasse é o do título (como o desktop)
		...(chave === 'cancelados' ? { valor: centavos(i.valor_titulo) } : {}),
	};
}

/** Uma linha por chave (a primeira), como o "group by" do desktop. */
function unicos(linhas, chave) {
	const vistos = new Set();
	return linhas.filter((l) => { const k = chave(l); if (vistos.has(k)) return false; vistos.add(k); return true; });
}

// ---------------------------------------------------------------- condições do "Filtrar"

/*
 * p: { codigo, filial, inicio, fim, proprietarios, inativos, ordem_locacao }. Os trechos com :parametros usam `repl`.
 * Recebidos, 13º, 13º de todos, cancelados, repasse de extras e Res Sperata filtram pelo VENCIMENTO do título (como o
 * desktop); extras do proprietário pela data de referência, sem data inicial.
 */
function trechos(p) {
	const livre = (coluna) => `(COALESCE(${coluna}, 0) = 0${p.codigo ? ` OR ${coluna} = :codigo` : ''})`;
	const vencimento = [p.inicio ? 'R.VENCIMENTO >= :inicio' : '', 'R.VENCIMENTO <= :fim'].filter(Boolean);
	return {
		livreLR: livre('LR.LIG_ID_ORDEM_CONTRATO_ADM'),
		livreM: livre('M.LIG_ID_ORDEM_ADM'),
		livreE: livre('E.LIG_ID_ORDEM_ADM'),
		vencimento,
		vencimentoValido: dataBoa('R.VENCIMENTO'),
		proprietarios: p.proprietarios.length ? ['M.LIG_ID_PROPRIETARIO IN (:proprietarios)'] : [],
		inativos: p.inativos === 'S' ? [] : ["A.ATIVO = 'True'"],
		// Título já repassado em definitivo para este proprietário
		naoRepassado: `NOT EXISTS (SELECT 1 FROM mvto_contrato_adm z WHERE z.LIG_CODIGO_CT_RECEB_GERADOR = ${TITULO_LR}
			AND z.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO AND z.DEFINITIVO = 'S')`,
		// Movimento com baixa parcial já repassado ou em outra ordem
		mvtoLivre: `NOT EXISTS (SELECT 1 FROM locacao_ct_receb k WHERE k.LIG_ID_MVTO_LOCA = LR.LIG_ID_MVTO_LOCA AND k.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO
			AND (k.SITUACAO_REPASSE = 'F' OR (k.LIG_ID_ORDEM_CONTRATO_ADM > 0${p.codigo ? ' AND k.LIG_ID_ORDEM_CONTRATO_ADM <> :codigo' : ''})))`,
	};
}

/** Condições de cada tipo no "Filtrar" (u_cadastroOrdensContratoAdm.pas, btnFiltrarClick). */
function condicoes(chave, p) {
	const t = trechos(p);
	switch (chave) {
	case 'garantidos':
		return [
			`${TITULO_LR} > 0`, "LR.DECIMO = 'N'", "T.REPASSE_GERAR_REPASSE = 'S'", "A.ALUGUEL_GARANTIDO = 'S'",
			"COALESCE(LR.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C')", "M.REPASSAR = 'S'",
			"((R.PARCIAL = 'S' AND COALESCE(R.AGRUP_DESTINO, 0) <> 0) OR (R.PARCIAL = 'N' AND COALESCE(R.AGRUP_DESTINO, 0) = 0))",
			'R.FILIAL = :filial', 'A.LIG_ID_FILIAL = R.FILIAL', ...t.proprietarios, ...t.vencimento, ...t.inativos,
			...(p.inativos === 'S' ? ['EXISTS (SELECT 1 FROM contrato_adm_repasse PP WHERE PP.LIG_ID_CONTRATO = A.ID_CONTRATO AND PP.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO)'] : []),
			t.livreLR, t.livreM, t.naoRepassado, 'M.VALOR <> 0',
			// Outra ligação do mesmo aluguel (ordem de locação, proprietário, locação, imóvel) já em outra ordem de repasse
			`NOT EXISTS (SELECT 1 FROM locacao_ct_receb a2 LEFT JOIN mvto_locacoes m2 ON m2.ID_CONTROLE = a2.LIG_ID_MVTO_LOCA
				WHERE a2.LIG_ID_ORDEM_LOCACAO = LR.LIG_ID_ORDEM_LOCACAO AND a2.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO
				AND m2.LIG_ID_LOCACAO = M.LIG_ID_LOCACAO AND m2.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND a2.DECIMO = LR.DECIMO
				AND ((a2.LIG_ID_ORDEM_CONTRATO_ADM > 0 AND a2.LIG_ID_ORDEM_CONTRATO_ADM <> :codigo) OR (m2.LIG_ID_ORDEM_ADM > 0 AND m2.LIG_ID_ORDEM_ADM <> :codigo)))`,
		];
	case 'decimos':
		return [
			`${TITULO_LR} > 0`, 'M.LIG_ID_PROPRIETARIO = LR.LIG_ID_PROPRIETARIO', "M.DECIMO = 'S'", "A.ALUGUEL_GARANTIDO = 'S'", "M.REPASSAR = 'S'",
			'R.FILIAL = :filial', ...t.proprietarios, ...t.vencimento, t.vencimentoValido, 'R.VALOR_PAGO > 0', ...t.inativos,
			t.livreLR, t.livreM, t.mvtoLivre, t.naoRepassado,
		];
	case 'recebidos':
		return [
			'LR.LIG_CODIGO_CT_RECEB > 0', "T.TIPOADM <> 'P'", "T.REPASSE_GERAR_REPASSE = 'S'", "LR.BAIXA_PARCIAL = 'N'", "M.DECIMO = 'N'", "M.REPASSAR = 'S'",
			"A.ALUGUEL_GARANTIDO = 'N'", 'R.FILIAL = :filial', ...t.proprietarios, ...t.vencimento, t.vencimentoValido, 'R.VALOR_PAGO > 0',
			"COALESCE(LR.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C')", ...t.inativos, t.livreLR, t.livreM, t.mvtoLivre, t.naoRepassado,
		];
	case 'decimo_todos':
		return [
			`${TITULO_LR} > 0`, "COALESCE(LR.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C')", "T.REPASSE_GERAR_REPASSE = 'S'", "M.REPASSAR = 'S'", "M.DECIMO = 'S'",
			"A.ALUGUEL_GARANTIDO = 'N'", "R.PARCIAL = 'N'", 'R.FILIAL = :filial', ...t.proprietarios, ...t.vencimento, t.vencimentoValido, 'R.VALOR_PAGO > 0',
			...t.inativos, t.livreLR, t.livreM, t.mvtoLivre, t.naoRepassado,
		];
	case 'extras':
		return [
			"E.SITUACAO IN ('A', 'P')", 'E.DATA_REFER <= :fim', 'A.LIG_ID_FILIAL = :filial',
			...(p.proprietarios.length ? ['E.LIG_ID_PROPRIETARIO IN (:proprietarios)'] : []), t.livreE,
		];
	case 'repasse_extras':
		return [
			"M.TIPO_LANCAMENTO = 'EX'", "M.REPASSAR = 'S'", "T.TIPOADM <> 'P'", "T.REPASSE_GERAR_REPASSE = 'S'", t.livreM, ...t.vencimento, t.vencimentoValido,
			'R.VALOR_PAGO > 0', ...t.proprietarios, 'A.LIG_ID_FILIAL = :filial', ...t.inativos,
		];
	case 'faturloja':
		return [
			"M.TIPO_LANCAMENTO IN ('F', 'FT')", "M.REPASSAR = 'S'", "R.PARCIAL = 'N'", ...t.proprietarios, 'A.LIG_ID_FILIAL = :filial', ...t.inativos,
			...(p.ordem_locacao ? ['M.LIG_ID_ORDEM = :ordemLocacao'] : []), ...t.vencimento, t.livreM, ...condicoesRepasseFatur(p),
		];
	case 'luvas':
		return [
			"M.TIPO_LANCAMENTO LIKE 'R%'", "M.REPASSAR = 'S'", "T.TIPOADM <> 'P'", "T.REPASSE_GERAR_REPASSE = 'S'", 'COALESCE(M.LIG_ID_MVTO_ADM, 0) = 0',
			"R.PARCIAL = 'N'", "LR.BAIXA_PARCIAL = 'N'", 'R.VALOR_PAGO <> 0', ...t.vencimento, ...t.proprietarios, ...t.inativos, 'A.LIG_ID_FILIAL = :filial',
			t.livreLR, t.livreM, t.naoRepassado,
			`NOT EXISTS (SELECT 1 FROM locacao_ct_receb k WHERE k.LIG_ID_MVTO_LOCA = LR.LIG_ID_MVTO_LOCA AND k.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO
				AND k.LIG_ID_ORDEM_CONTRATO_ADM > 0${p.codigo ? ' AND k.LIG_ID_ORDEM_CONTRATO_ADM <> :codigo' : ''})`,
		];
	case 'cancelados':
		return [
			"LR.PARCELA_CANCELAMENTO = 'S'", 'LR.LIG_CODIGO_CT_RECEB > 0', "COALESCE(LR.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C')", "LR.BAIXA_PARCIAL = 'N'",
			"T.REPASSE_GERAR_REPASSE = 'S'", "M.REPASSAR = 'S'", ...t.vencimento, t.vencimentoValido, 'R.VALOR_PAGO > 0', ...t.proprietarios,
			'A.LIG_ID_FILIAL = :filial', t.livreM,
		];
	default:
		return ['1 = 0'];
	}
}

/** Faturamento de loja já repassado em definitivo (movimento RF do proprietário) ou ligado a outra ordem. */
function condicoesRepasseFatur() {
	return [
		`NOT EXISTS (SELECT 1 FROM mvto_contrato_adm z WHERE z.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO AND z.LIG_ID_LOCACAO = M.LIG_ID_LOCACAO
			AND z.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND z.DEFINITIVO = 'S' AND z.TIPO_LANCAMENTO = 'RF'
			AND (COALESCE(${TITULO_LR}, 0) = 0 OR z.LIG_CODIGO_CT_RECEB_GERADOR = ${TITULO_LR}))`,
		`NOT EXISTS (SELECT 1 FROM locacao_ct_receb a2 LEFT JOIN mvto_locacoes m2 ON m2.ID_CONTROLE = a2.LIG_ID_MVTO_LOCA
			WHERE a2.LIG_ID_ORDEM_LOCACAO = M.LIG_ID_ORDEM AND a2.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO AND m2.LIG_ID_LOCACAO = M.LIG_ID_LOCACAO
			AND m2.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND a2.LIG_CODIGO_CT_RECEB = ${TITULO_LR} AND a2.DECIMO = 'N' AND m2.TIPO_LANCAMENTO = 'F'
			AND a2.LIG_ID_ORDEM_CONTRATO_ADM > 0 AND a2.LIG_ID_ORDEM_CONTRATO_ADM <> :codigo)`,
	];
}

const ORDEM_LINHAS = 'ORDER BY documento, imovel_nome, mvto';

/** Executa o SELECT do tipo com as condições e devolve os itens normalizados (uma linha por item). */
async function buscarTipo(chave, where, repl, transaction) {
	const base = TIPOS[chave].base;
	if (base === 'extra') {
		const linhas = await consultar(`${selectExtras()} WHERE ${where.join(' AND ')} ORDER BY imovel_nome, E.DATA_REFER, E.ID_CONTROLE`, repl, transaction);
		return unicos(linhas, (l) => l.id).map((l) => normalizar(chave, l));
	}
	if (base === 'lr') {
		const linhas = await consultar(`${selectLR()} WHERE ${where.join(' AND ')} ORDER BY ligacao`, repl, transaction);
		// Como o desktop (group by LR.LIG_ID_MVTO_LOCA): uma linha por movimento, a de menor ligação
		const itens = unicos(linhas, (l) => l.mvto).map((l) => normalizar(chave, l));
		return itens.sort((a, b) => String(a.documento).localeCompare(String(b.documento)) || a.mvto - b.mvto);
	}
	const linhas = await consultar(`${selectM()} WHERE ${where.join(' AND ')} ${ORDEM_LINHAS}`, repl, transaction);
	return unicos(linhas, (l) => l.mvto).map((l) => normalizar(chave, l));
}

/**
 * Os itens que podem entrar na ordem (o "Filtrar" do desktop). Só os tipos marcados são consultados. Com aluguel
 * garantido, o repasse de extras traz também os extras (E) das locações garantidas e o faturamento de loja traz o
 * faturamento (F) gerado no mesmo título do aluguel garantido — e o aluguel garantido do faturamento de loja.
 */
async function itensDisponiveis(p, transaction) {
	const itens = Object.fromEntries(CHAVES_TIPOS.map((c) => [c, []]));
	const repl = {
		codigo: p.codigo || 0, filial: p.filial, inicio: p.inicio, fim: p.fim, proprietarios: p.proprietarios.length ? p.proprietarios : [0],
		ordemLocacao: p.ordem_locacao || 0,
	};
	await Promise.all(CHAVES_TIPOS.filter((c) => p[TIPOS[c].opcao] === 'S').map(async (chave) => {
		itens[chave] = await buscarTipo(chave, condicoes(chave, p), repl, transaction);
	}));

	if (p.considerar_aluguel_garantido === 'S' && itens.garantidos.length) {
		const locacoes = [...new Set(itens.garantidos.map((g) => g.locacao))];
		if (p.repassar_extras === 'S') {
			// Extras (E) das locações garantidas cobrados com o aluguel garantido (UNION do desktop)
			const extrasGarantidos = await buscarTipo('repasse_extras', [
				"M.TIPO_LANCAMENTO = 'E'", "M.REPASSAR = 'S'", "COALESCE(M.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C')", "L.ATIVO = 'True'",
				...(p.inativos === 'S' ? [] : ["A.ATIVO = 'True'"]), trechos(p).livreM, 'A.LIG_ID_FILIAL = :filial', 'M.LIG_ID_LOCACAO IN (:locacoesGarantidas)',
				...trechos(p).proprietarios,
				`EXISTS (SELECT 1 FROM locacao_ct_receb LR1 JOIN ${financeiro()}.ct_receb R1 ON R1.CODIGO = LR1.LIG_CODIGO_CT_RECEB
					LEFT JOIN mvto_locacoes M1 ON M1.ID_CONTROLE = LR1.LIG_ID_MVTO_LOCA
					LEFT JOIN contrato_adm A1 ON A1.LIG_ID_IMOVEL = M1.LIG_ID_IMOVEL AND A1.TIPO_IMOVEL = M1.TIPO_IMOVEL
					WHERE LR1.LIG_CODIGO_CT_RECEB > 0 AND COALESCE(LR1.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C') AND R1.PARCIAL = 'N' AND LR1.BAIXA_PARCIAL = 'N'
					AND LR1.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO AND LR1.LIG_ID_ORDEM_LOCACAO = M.LIG_ID_ORDEM AND M1.LIG_ID_LOCACAO = M.LIG_ID_LOCACAO
					AND M1.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND A1.ALUGUEL_GARANTIDO = 'S' AND A1.LIG_ID_FILIAL = A.LIG_ID_FILIAL
					${p.inativos === 'S' ? '' : "AND A1.ATIVO = 'True'"} ${p.inicio ? 'AND R1.VENCIMENTO >= :inicio' : ''} AND R1.VENCIMENTO <= :fim)`,
			], { ...repl, locacoesGarantidas: locacoes }, transaction);
			const ja = new Set(itens.repasse_extras.map((i) => i.id));
			itens.repasse_extras.push(...extrasGarantidos.filter((i) => !ja.has(i.id)));
		}
		if (p.repassar_faturloja === 'S') {
			// Faturamento de loja (F) gerado no mesmo aluguel garantido: entra com o título do aluguel
			const chaves = itens.garantidos.map((g) => [g.ordem_locacao, g.imovel, g.locacao, g.proprietario]);
			const linhas = await consultar(`${selectM()} WHERE (M.LIG_ID_ORDEM, M.LIG_ID_IMOVEL, M.LIG_ID_LOCACAO, M.LIG_ID_PROPRIETARIO) IN (:chaves)
				AND M.TIPO_LANCAMENTO = 'F' AND M.REPASSAR = 'S' AND A.LIG_ID_FILIAL = :filial AND ${trechos(p).livreM}
				AND NOT EXISTS (SELECT 1 FROM mvto_contrato_adm z WHERE z.LIG_ID_PROPRIETARIO = M.LIG_ID_PROPRIETARIO AND z.LIG_ID_LOCACAO = M.LIG_ID_LOCACAO
					AND z.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL AND z.DEFINITIVO = 'S' AND z.TIPO_LANCAMENTO = 'RF') ${ORDEM_LINHAS}`, { ...repl, chaves }, transaction);
			const porChave = new Map(itens.garantidos.map((g) => [[g.ordem_locacao, g.imovel, g.locacao, g.proprietario].join('|'), g]));
			const ja = new Set(itens.faturloja.map((i) => i.id));
			for (const l of unicos(linhas, (x) => x.mvto)) {
				const item = normalizar('faturloja', l);
				if (ja.has(item.id)) continue;
				const g = porChave.get([item.ordem_locacao, item.imovel, item.locacao, item.proprietario].join('|'));
				if (g) Object.assign(item, { titulo: g.titulo, documento: g.documento, vencimento: g.vencimento, data_pgto: g.data_pgto, do_garantido: 'S' });
				itens.faturloja.push(item);
				ja.add(item.id);
			}
		}
	}
	if (p.considerar_aluguel_garantido === 'S' && itens.faturloja.length) {
		// Aluguel garantido do faturamento de loja (FiltrarGarantidosFaturamentoLoja): o aluguel (P) do mesmo período e imóvel
		const chaves = unicos(itens.faturloja.map((f) => [f.ordem_locacao, f.imovel, f.locacao, f.proprietario]), (k) => k.join('|'));
		const garantidos = await buscarTipo('garantidos', [
			'(M.LIG_ID_ORDEM, M.LIG_ID_IMOVEL, M.LIG_ID_LOCACAO, M.LIG_ID_PROPRIETARIO) IN (:chaves)', `${TITULO_LR} > 0`, "M.REPASSAR = 'S'",
			"A.ALUGUEL_GARANTIDO = 'S'", "COALESCE(LR.SITUACAO_REPASSE, 'A') NOT IN ('F', 'C')", 'R.FILIAL = :filial', "LR.DECIMO = 'N'",
			trechos(p).livreLR, trechos(p).livreM, trechos(p).naoRepassado,
		], { ...repl, chaves }, transaction);
		const ja = new Set(itens.garantidos.map((g) => g.id));
		itens.garantidos.push(...garantidos.filter((g) => !ja.has(g.id)));
	}
	return itens;
}

/** Totais como o desktop (AtualizarTotal*): extras do proprietário com sinal (débito subtrai). */
function totalizar(itens) {
	const soma = (lista) => centavos((lista || []).reduce((t, i) => t + (Number(i.valor) || 0), 0));
	const totais = {};
	for (const chave of CHAVES_TIPOS) {
		totais[chave] = chave === 'extras'
			? centavos((itens.extras || []).reduce((t, i) => t + (i.deb_cre === 'D' ? -1 : 1) * (Number(i.valor) || 0), 0))
			: soma(itens[chave]);
	}
	// O rodapé do desktop soma garantidos, recebidos, extras, Res Sperata e cancelados; aqui entram todos os tipos
	totais.geral = centavos(CHAVES_TIPOS.reduce((t, c) => t + totais[c], 0));
	return totais;
}

// ---------------------------------------------------------------- leitura da ordem

const COLUNAS_SN = CHAVES_TIPOS.map((c) => `O.${TIPOS[c].coluna} ${TIPOS[c].opcao}`).join(', ');

const CAMPOS_ORDEM = () => `O.ID_ORDEM codigo, TRIM(O.DESCRICAO) descricao, O.LIG_ID_FILIAL filial, ${SQL.empresa()} empresa_nome,
	COALESCE(O.SITUACAO, 'A') situacao, ${dataSql('O.DATA_CADASTRO')} data_cadastro, ${dataSql('O.DATA_ALTERACAO')} data_alteracao,
	${dataSql('O.DATA_FATURAMENTO')} data_faturamento, ${dataSql('O.DATA_REFER_FATUR')} data_refer_fatur, ${SQL.mesReferencia()} mes_referencia,
	${dataSql('O.DATA_PGTO_INICIAL')} data_pgto_inicial, ${dataSql('O.DATA_PGTO_FINAL')} data_pgto_final,
	${dataSql('O.DATA_LANCAMENTO')} data_lancamento, ${dataSql('O.DATA_VENCIMENTO')} data_vencimento, ${COLUNAS_SN},
	O.CONSIDERAR_CONTRATOS_INATIVOS considerar_contratos_inativos, COALESCE(O.TOTAL_VALOR, 0) total_valor,
	COALESCE(O.LIG_ID_PLANO_FINANCEIRO, 0) plano_financeiro, ${SQL.plano()} plano_nome,
	COALESCE(O.LIG_ID_TIPO_RECEBIMENTO, 0) tipo_recebimento, ${SQL.tipoRecebimento()} tipo_recebimento_nome,
	COALESCE(O.LIG_ID_CENTROCUSTO, 0) centro_custo, ${SQL.centroCusto()} centro_custo_nome,
	COALESCE(O.FILTRO_ORDEM_LOCACAO, 0) ordem_locacao, ${SQL.ordemLocacao()} ordem_locacao_nome, ${SQL.qtdProprietarios()} qtd_proprietarios`;

function normalizarOrdem(o) {
	const s = (v) => (v === 'S' ? 'S' : 'N');
	return {
		...o,
		codigo: codificar(o.codigo),
		numero: Number(o.codigo) || 0,
		descricao: o.descricao || '',
		filial: Number(o.filial) || 0,
		empresa_nome: String(o.empresa_nome || '').trim(),
		situacao: o.situacao || 'A',
		situacao_nome: filtros.SITUACOES[o.situacao] || o.situacao || '',
		mes_referencia: o.mes_referencia || '',
		...Object.fromEntries(CHAVES_TIPOS.map((c) => [TIPOS[c].opcao, s(o[TIPOS[c].opcao])])),
		considerar_contratos_inativos: s(o.considerar_contratos_inativos),
		total_valor: centavos(o.total_valor),
		plano_financeiro: Number(o.plano_financeiro) || 0,
		plano_nome: o.plano_nome || '',
		tipo_recebimento: Number(o.tipo_recebimento) || 0,
		tipo_recebimento_nome: o.tipo_recebimento_nome || '',
		centro_custo: Number(o.centro_custo) || 0,
		centro_custo_nome: o.centro_custo_nome || '',
		ordem_locacao: Number(o.ordem_locacao) || 0,
		ordem_locacao_nome: o.ordem_locacao_nome || '',
		qtd_proprietarios: Number(o.qtd_proprietarios) || 0,
	};
}

/** Ordem (cabeçalho) no formato da tela, ou null (inexistente ou de empresa não liberada). */
async function ler(codigo, filtroFilial = '', transaction) {
	const [o] = await consultar(`SELECT ${CAMPOS_ORDEM()} FROM ${filtros.FROM()} WHERE O.ID_ORDEM = :codigo ${filtroFilial}`, { codigo }, transaction);
	return o ? normalizarOrdem(o) : null;
}

async function lerOuFalhar(codigo, filtroFilial = '', transaction) {
	const o = await ler(codigo, filtroFilial, transaction);
	if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${codificar(codigo)} não encontrada.`);
	return o;
}

/** Proprietários do filtro da ordem. */
async function proprietariosDaOrdem(codigo, transaction) {
	const linhas = await consultar(`SELECT f.LIG_ID_PROPRIETARIO proprietario, TRIM(c.RAZAO_SOCIAL) nome, TRIM(c.NOME_FANTASIA) fantasia, TRIM(c.CNPJ) documento
		FROM ordens_contrato_adm_filtro f LEFT JOIN ${publico()}.cad_forn c ON c.CODIGO = f.LIG_ID_PROPRIETARIO
		WHERE f.LIG_ID_ORDEM = :codigo ORDER BY c.RAZAO_SOCIAL`, { codigo }, transaction);
	return linhas.map((l) => ({ proprietario: n(l.proprietario), nome: l.nome || '', fantasia: l.fantasia || '', documento: l.documento || '' }));
}

/**
 * Itens ligados à ordem (todas as situações), separados pelos tipos como o ExibirDadosAlteracao do desktop: ligações
 * do 13º vão para "13º de todos" quando a ordem tem essa opção; as demais, pelo contrato garantido do imóvel.
 */
async function itensDaOrdem(ordem, transaction) {
	const codigo = ordem.numero;
	const repl = { codigo };
	const [ligacoes, movimentos, extras] = await Promise.all([
		consultar(`${selectLR()} WHERE LR.LIG_ID_ORDEM_CONTRATO_ADM = :codigo ORDER BY ligacao`, repl, transaction),
		consultar(`${selectM()} WHERE M.LIG_ID_ORDEM_ADM = :codigo AND (M.TIPO_LANCAMENTO IN ('EX', 'E', 'F', 'FT') OR M.TIPO_LANCAMENTO LIKE 'R%'
			OR (M.TIPO_LANCAMENTO = 'P' AND LR.PARCELA_CANCELAMENTO = 'S'
				AND NOT EXISTS (SELECT 1 FROM locacao_ct_receb k WHERE k.LIG_ID_MVTO_LOCA = M.ID_CONTROLE AND k.LIG_ID_ORDEM_CONTRATO_ADM = :codigo))) ${ORDEM_LINHAS}`, repl, transaction),
		consultar(`${selectExtras()} WHERE E.LIG_ID_ORDEM_ADM = :codigo ORDER BY imovel_nome, E.DATA_REFER, E.ID_CONTROLE`, repl, transaction),
	]);
	const itens = Object.fromEntries(CHAVES_TIPOS.map((c) => [c, []]));
	for (const l of unicos(ligacoes, (x) => `${x.titulo}-${x.mvto}`)) {
		let chave;
		if (l.decimo === 'S') chave = ordem.decimo_todos === 'S' ? 'decimo_todos' : 'decimos';
		else chave = Number(l.garantido) ? 'garantidos' : 'recebidos';
		itens[chave].push(normalizar(chave, l));
	}
	for (const l of unicos(movimentos, (x) => x.mvto)) {
		const tipo = String(l.tipo_lancamento || '');
		const chave = tipo === 'P' ? 'cancelados' : (tipo === 'F' || tipo === 'FT') ? 'faturloja' : tipo.startsWith('R') ? 'luvas' : 'repasse_extras';
		itens[chave].push(normalizar(chave, l));
	}
	itens.extras = unicos(extras, (x) => x.id).map((l) => normalizar('extras', l));
	return itens;
}

/** GET /ordem_repasse/:id — a ordem, os proprietários do filtro e os itens ligados (com os totais). */
async function lerCompleto(id, filtroFilial = '', transaction) {
	const codigo = codigoReal(id);
	const ordem = await lerOuFalhar(codigo, filtroFilial, transaction);
	const [proprietarios, itens] = await Promise.all([proprietariosDaOrdem(codigo, transaction), itensDaOrdem(ordem, transaction)]);
	return { ...ordem, proprietarios, ...itens, totais: totalizar(itens) };
}

// ---------------------------------------------------------------- listagem

const ORDENACOES = {
	codigo: 'O.ID_ORDEM',
	descricao: 'O.DESCRICAO',
	filial: 'O.LIG_ID_FILIAL',
	situacao: 'O.SITUACAO',
	data_cadastro: 'O.DATA_CADASTRO',
	data_alteracao: 'O.DATA_ALTERACAO',
	data_faturamento: 'O.DATA_FATURAMENTO',
	data_refer_fatur: 'O.DATA_REFER_FATUR',
	data_pgto_inicial: 'O.DATA_PGTO_INICIAL',
	data_pgto_final: 'O.DATA_PGTO_FINAL',
	data_lancamento: 'O.DATA_LANCAMENTO',
	data_vencimento: 'O.DATA_VENCIMENTO',
	total_valor: 'O.TOTAL_VALOR',
	plano_financeiro: 'plano_nome',
	tipo_recebimento: 'tipo_recebimento_nome',
	centro_custo: 'centro_custo_nome',
	qtd_proprietarios: 'qtd_proprietarios',
	ordem_locacao: 'O.FILTRO_ORDEM_LOCACAO',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, O.ID_ORDEM DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, O.ID_ORDEM DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: as mais novas primeiro
	return 'O.ID_ORDEM DESC';
}

const situacoesPedidas = (v) => [...new Set(String(v || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => filtros.SITUACOES[s]))];

/**
 * Listagem: busca (número da ordem, descrição, proprietário ou imóvel do movimento gerado, proprietário do filtro),
 * situações, período de cadastro, mês de referência, empresa, proprietário, ids, filtro avançado, colunas escolhidas,
 * ordem e página. Devolve também o total do valor das ordens do filtro.
 */
async function listar(q, { permitido, filtroFilial = '' }) {
	const where = [`O.ID_ORDEM <> 0 ${filtroFilial}`];
	const repl = {};
	if (inteiro(q.filial)) { where.push('O.LIG_ID_FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `O.ID_ORDEM IN (${ids.join(',')})` : '1 = 0');
	}
	const situacoes = situacoesPedidas(q.situacao);
	if (situacoes.length) where.push(`COALESCE(O.SITUACAO, 'A') IN (${situacoes.map((s) => `'${s}'`).join(',')})`);
	if (dataIso(q.inicio)) { where.push('O.DATA_CADASTRO >= :inicio'); repl.inicio = dataIso(q.inicio); }
	if (dataIso(q.fim)) { where.push('O.DATA_CADASTRO <= :fim'); repl.fim = dataIso(q.fim); }
	if (dataIso(q.referencia_inicio)) { where.push('O.DATA_REFER_FATUR >= :refInicio'); repl.refInicio = dataIso(q.referencia_inicio); }
	if (dataIso(q.referencia_fim)) { where.push('O.DATA_REFER_FATUR <= :refFim'); repl.refFim = dataIso(q.referencia_fim); }
	if (inteiro(q.proprietario)) { where.push(SQL.temProprietario(':proprietario')); repl.proprietario = inteiro(q.proprietario); }

	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = [
			"COALESCE(O.DESCRICAO, '') LIKE :texto",
			// Como o desktop: proprietário ou imóvel do movimento gerado na prévia/faturamento
			`EXISTS (SELECT 1 FROM mvto_contrato_adm x LEFT JOIN boxes b ON b.ID_BOX = x.LIG_ID_IMOVEL
				LEFT JOIN ${publico()}.cad_forn ff ON ff.CODIGO = x.LIG_ID_PROPRIETARIO
				WHERE x.LIG_ID_ORDEM_ADM = O.ID_ORDEM AND (ff.RAZAO_SOCIAL LIKE :texto OR ff.NOME_FANTASIA LIKE :texto OR b.NUMERO LIKE :texto))`,
			// Ordem ainda sem movimento: proprietários do filtro
			`EXISTS (SELECT 1 FROM ordens_contrato_adm_filtro f JOIN ${publico()}.cad_forn ff ON ff.CODIGO = f.LIG_ID_PROPRIETARIO
				WHERE f.LIG_ID_ORDEM = O.ID_ORDEM AND (ff.RAZAO_SOCIAL LIKE :texto OR ff.NOME_FANTASIA LIKE :texto))`,
		];
		if (/^\d+$/.test(texto)) {
			busca.unshift('O.ID_ORDEM = :codigoBusca');
			repl.codigoBusca = codigoReal(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroOrdem('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(O.TOTAL_VALOR) total_valor FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const totais = { total: Number(t.total) || 0, total_valor: centavos(t.total_valor) };
	const resposta = { ...totais, totais: { total_valor: totais.total_valor } };
	if (q.somente_total === '1') return resposta;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_ORDEM()} ${colunasGrid.selectExtra(catalogo, extras)}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...resposta, data: linhas.map(normalizarOrdem) };
}

// ---------------------------------------------------------------- opções

/** Parâmetro "Exigir empresa" (principal.parametros.EXIGIR_EMPRESA): com S, a tela sugere a empresa do usuário. */
async function exigirEmpresa() {
	try {
		const [p] = await consultar('SELECT EXIGIR_EMPRESA e FROM parametros LIMIT 1');
		return p && p.e === 'S' ? 'S' : 'N';
	} catch (e) {
		return 'N';
	}
}

/** GET /ordem_repasse/opcoes — empresas liberadas, tipos de recebimento, centros de custo e o valor inicial das opções. */
async function opcoes(empresas) {
	const [tipos, centros, [garantido], exigir] = await Promise.all([
		filtros.tiposRecebimento(), filtros.centrosCusto(),
		consultar("SELECT EXISTS (SELECT 1 FROM contrato_adm WHERE ALUGUEL_GARANTIDO = 'S') tem"), exigirEmpresa(),
	]);
	return {
		empresas,
		tipos_recebimento: tipos,
		centros_custo: centros,
		// Como o desktop: com contrato de aluguel garantido, a ordem nova já vem com "Aluguel garantido"; senão, "Recebidos"
		opcao_inicial: Number(garantido && garantido.tem) ? 'considerar_aluguel_garantido' : 'considerar_titulos',
		exigir_empresa: exigir,
	};
}

// ---------------------------------------------------------------- filtrar (sem gravar)

/** Lê e confere os parâmetros do filtro (os mesmos do filtrar e da gravação). */
function lerParametrosFiltro(corpo, problemas) {
	const p = {
		codigo: codigoReal(corpo.codigo),
		filial: inteiro(corpo.filial),
		inicio: dataIso(corpo.data_pgto_inicial),
		fim: dataIso(corpo.data_pgto_final),
		inativos: sn(corpo.considerar_contratos_inativos),
		ordem_locacao: inteiro(corpo.ordem_locacao),
		proprietarios: listaIds((Array.isArray(corpo.proprietarios) ? corpo.proprietarios : []).map((x) => (x && typeof x === 'object' ? x.proprietario : x))),
	};
	for (const chave of CHAVES_TIPOS) p[TIPOS[chave].opcao] = sn(corpo[TIPOS[chave].opcao]);
	if (!p.filial) problemas.push('Informe a empresa.');
	if (!p.fim) problemas.push('Informe a data final do período.');
	if (corpo.data_pgto_inicial && !p.inicio) problemas.push('Data inicial do período inválida.');
	if (p.inicio && p.fim && p.inicio > p.fim) problemas.push('A data inicial do período é depois da data final.');
	if (CHAVES_TIPOS.every((c) => p[TIPOS[c].opcao] !== 'S')) problemas.push('Marque o que a ordem repassa (recebidos, aluguel garantido, 13º, extras...).');
	// O filtro de ordem de aluguel só vale para o faturamento de loja (como o desktop)
	if (p.repassar_faturloja !== 'S') p.ordem_locacao = 0;
	return p;
}

/** POST /ordem_repasse/filtrar — o "Filtrar" do cadastro, sem gravar nada. */
async function filtrar(corpo = {}, { filtroFilial = '', liberada } = {}) {
	const problemas = [];
	const p = lerParametrosFiltro(corpo, problemas);
	if (p.filial && liberada && !(await liberada(p.filial))) problemas.push(`A empresa ${p.filial} não está liberada para você.`);
	if (p.codigo) {
		const ordem = await ler(p.codigo, filtroFilial);
		if (!ordem) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${codificar(p.codigo)} não encontrada.`);
	}
	if (problemas.length) throw invalido(problemas);
	const itens = await itensDisponiveis(p);
	return { ...itens, totais: totalizar(itens), avisos: await avisosSemContrato(p, itens) };
}

/** Aviso do desktop (VerContratoAdmRecebidos): imóveis dos recebidos/13º sem contrato de administração. Não bloqueia. */
async function avisosSemContrato(p, itens) {
	const lista = [...itens.recebidos, ...itens.decimos, ...itens.decimo_todos];
	if (!lista.length) return [];
	const semContrato = await consultar(`SELECT DISTINCT M.LIG_ID_IMOVEL imovel, ${imovelNome('M')} imovel_nome FROM mvto_locacoes M
		${joinsImovel('M')} WHERE M.ID_CONTROLE IN (:mvtos) AND NOT EXISTS (SELECT 1 FROM contrato_adm A WHERE A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL
		AND A.TIPO_IMOVEL = M.TIPO_IMOVEL)`, { mvtos: lista.map((i) => i.mvto) });
	return semContrato.length
		? [`Imóveis sem contrato de administração (necessário para o repasse): ${semContrato.map((s) => s.imovel_nome || s.imovel).join(', ')}.`]
		: [];
}

// ---------------------------------------------------------------- gravação

async function conferirVinculos(d, problemas) {
	const [empresa] = await consultar("SELECT FILIAL f FROM empresas WHERE FILIAL = :f AND COALESCE(ATIVO, 'S') <> 'N'", { f: d.filial });
	if (!empresa) problemas.push(`A empresa ${d.filial} não existe ou está inativa.`);
	if (d.plano_financeiro) {
		const [p] = await consultar('SELECT CODIGO FROM plano_financeiro WHERE CODIGO = :c', { c: d.plano_financeiro });
		if (!p) problemas.push(`O plano financeiro ${d.plano_financeiro} não existe.`);
	}
	if (d.tipo_recebimento) {
		const [t] = await consultar(`SELECT CODIGO, ATIVO FROM ${financeiro()}.tip_rece WHERE CODIGO = :c`, { c: d.tipo_recebimento });
		if (!t) problemas.push(`O tipo de pagamento ${d.tipo_recebimento} não existe.`);
		else if (t.ATIVO === 'N') problemas.push(`O tipo de pagamento ${d.tipo_recebimento} está inativo.`);
	}
	if (d.centro_custo) {
		const [c] = await consultar('SELECT CODIGO FROM centro_custo WHERE CODIGO = :c', { c: d.centro_custo });
		if (!c) problemas.push(`O centro de custo ${d.centro_custo} não existe.`);
	}
	if (d.ordem_locacao) {
		const [o] = await consultar('SELECT ID_ORDEM, LIG_ID_FILIAL filial FROM ordens_locacao_parcelas WHERE ID_ORDEM = :c', { c: d.ordem_locacao });
		if (!o) problemas.push(`A ordem de aluguel ${d.ordem_locacao} não existe.`);
	}
	if (d.proprietarios.length) {
		const linhas = await consultar(`SELECT CODIGO c FROM ${publico()}.cad_forn WHERE CODIGO IN (:l)`, { l: d.proprietarios });
		const achados = new Set(linhas.map((l) => Number(l.c)));
		const faltando = d.proprietarios.filter((x) => !achados.has(x));
		if (faltando.length) problemas.push(`Proprietário(s) não encontrado(s): ${faltando.join(', ')}.`);
	}
}

/** Lê os ids enviados de um tipo ("título-movimento" nas ligações; número nos demais). */
function idsDoCorpo(chave, valores) {
	const lista = Array.isArray(valores) ? valores : [];
	const ids = lista.map((v) => (v && typeof v === 'object' ? v.id : v)).map((v) => String(v ?? '').trim()).filter(Boolean);
	return [...new Set(TIPOS[chave].base === 'lr' ? ids.filter((v) => /^\d+-\d+$/.test(v)) : ids.filter((v) => /^\d+$/.test(v)).map((v) => String(Number(v))))];
}

/**
 * Lê e valida o corpo da gravação (422 com todos os problemas). Refaz o filtro no servidor e recusa os itens que não
 * estão nele. Devolve os dados prontos para gravar, os itens escolhidos e os avisos.
 */
async function validar(corpo, { antes, liberada, transaction }) {
	const problemas = [];
	const p = lerParametrosFiltro({ ...corpo, codigo: antes ? antes.numero : 0 }, []);
	if (!p.filial) problemas.push('Informe a empresa.');
	else if (liberada && !(await liberada(p.filial))) problemas.push(`A empresa ${p.filial} não está liberada para você.`);
	const descricao = String(corpo.descricao ?? '').trim();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > 100) problemas.push('A descrição passa de 100 caracteres.');
	const referencia = dataIso(corpo.data_refer_fatur);
	if (!referencia) problemas.push('Informe o mês de referência.');
	if (!p.fim) problemas.push('Informe a data final do período.');
	if (corpo.data_pgto_inicial && !p.inicio) problemas.push('Data inicial do período inválida.');
	if (p.inicio && p.fim && p.inicio > p.fim) problemas.push('A data inicial do período é depois da data final.');
	const lancamento = dataIso(corpo.data_lancamento);
	if (!lancamento) problemas.push('Informe a data de lançamento dos títulos.');
	const vencimento = dataIso(corpo.data_vencimento);
	if (corpo.data_vencimento && !vencimento) problemas.push('Data de vencimento dos títulos inválida.');
	if (lancamento && vencimento && vencimento < lancamento) problemas.push('A data de vencimento não pode ser anterior à data de lançamento.');
	const d = {
		filial: p.filial, descricao, data_refer_fatur: referencia ? fimDoMes(referencia) : '', inicio: p.inicio, fim: p.fim,
		data_lancamento: lancamento, data_vencimento: vencimento || lancamento, plano_financeiro: inteiro(corpo.plano_financeiro),
		tipo_recebimento: inteiro(corpo.tipo_recebimento), centro_custo: inteiro(corpo.centro_custo), ordem_locacao: p.ordem_locacao,
		inativos: p.inativos, proprietarios: p.proprietarios,
	};
	if (!d.plano_financeiro) problemas.push('Informe a conta (plano) financeira.');
	if (!d.tipo_recebimento) problemas.push('Informe o tipo de pagamento.');

	// Itens escolhidos: o tipo marcado sem itens é desmarcado (como o desktop); tipo desmarcado não aceita itens
	const pedidos = {};
	const corpoItens = corpo.itens && typeof corpo.itens === 'object' ? corpo.itens : {};
	for (const chave of CHAVES_TIPOS) {
		const t = TIPOS[chave];
		const ids = idsDoCorpo(chave, corpoItens[chave]);
		if (ids.length && p[t.opcao] !== 'S') problemas.push(`${t.rotulo}: marque a opção para incluir os itens enviados.`);
		pedidos[chave] = p[t.opcao] === 'S' ? ids : [];
		d[t.opcao] = pedidos[chave].length ? 'S' : 'N';
	}
	if (CHAVES_TIPOS.every((c) => !pedidos[c].length)) problemas.push('Não há itens para gravar: filtre e mantenha pelo menos um item na ordem.');
	// Percentual da taxa de administração do repasse de extras (editável na grade, como o desktop)
	const percentuais = {};
	for (const v of (Array.isArray(corpoItens.repasse_extras) ? corpoItens.repasse_extras : [])) {
		if (v && typeof v === 'object' && v.id !== undefined) {
			const perc = Number(String(v.perc_taxa_adm ?? 0).replace(',', '.'));
			if (!Number.isFinite(perc) || perc < 0 || perc > 100) problemas.push(`Repasse de extras ${v.id}: percentual da taxa entre 0 e 100.`);
			else percentuais[String(Number(v.id))] = Math.round(perc * 100) / 100;
		}
	}
	if (d.filial) await conferirVinculos(d, problemas);

	// Os itens precisam estar no filtro refeito aqui
	const escolhidos = Object.fromEntries(CHAVES_TIPOS.map((c) => [c, []]));
	const filtroValido = p.filial && p.fim && !(p.inicio && p.inicio > p.fim) && !problemas.some((m) => m.includes(`empresa ${p.filial}`));
	if (filtroValido && CHAVES_TIPOS.some((c) => pedidos[c].length)) {
		const disponiveis = await itensDisponiveis({ ...p, ...Object.fromEntries(CHAVES_TIPOS.map((c) => [TIPOS[c].opcao, pedidos[c].length ? 'S' : 'N'])) }, transaction);
		for (const chave of CHAVES_TIPOS) {
			const porId = new Map(disponiveis[chave].map((i) => [i.id, i]));
			const fora = pedidos[chave].filter((id) => !porId.has(id));
			if (fora.length) {
				problemas.push(`${TIPOS[chave].rotulo}: ${fora.length === 1 ? 'o item' : 'os itens'} ${fora.slice(0, 20).join(', ')}${fora.length > 20 ? '...' : ''} não ${fora.length === 1 ? 'pode' : 'podem'} entrar nesta ordem (já em outra ordem, repassado, fora do período, da empresa ou dos proprietários do filtro). Filtre de novo.`);
			}
			escolhidos[chave] = pedidos[chave].filter((id) => porId.has(id)).map((id) => ({
				...porId.get(id), ...(chave === 'repasse_extras' && percentuais[id] !== undefined ? { perc_taxa_adm: percentuais[id] } : {}),
			}));
		}
	}
	if (problemas.length) throw invalido(problemas);
	return { d, escolhidos, totais: totalizar(escolhidos), avisos: [] };
}

/** Dois usuários com o mesmo item: o segundo a gravar recebe 409 e nada é gravado. */
const emUso = (rotulo) => new ErroOrdem('em_uso', `${rotulo}: alguns itens foram para outra ordem enquanto esta era gravada. Nada foi gravado: filtre de novo.`);
const afetadas = (meta) => Number(meta && meta.affectedRows !== undefined ? meta.affectedRows : (meta || 0));

/** Desliga da ordem tudo que não foi repassado (como o desktop no início do Gravar). */
async function desligar(c, transaction) {
	await executar("UPDATE locacao_ct_receb SET LIG_ID_ORDEM_CONTRATO_ADM = 0, SITUACAO_REPASSE = 'A' WHERE LIG_ID_ORDEM_CONTRATO_ADM = :c AND COALESCE(SITUACAO_REPASSE, 'A') <> 'F'", { c }, transaction);
	await executar("UPDATE locacao_parcelas SET LIG_ID_ORDEM_ADM = 0, SITUACAO_REPASSE = 'A' WHERE LIG_ID_ORDEM_ADM = :c AND COALESCE(SITUACAO_REPASSE, 'A') <> 'F'", { c }, transaction);
	await executar("UPDATE contrato_adm_extras SET LIG_ID_ORDEM_ADM = 0, LIG_ID_MVTO_ADM = 0, SITUACAO = 'A' WHERE LIG_ID_ORDEM_ADM = :c AND SITUACAO <> 'F'", { c }, transaction);
	await executar(`UPDATE mvto_locacoes SET LIG_ID_ORDEM_ADM = 0, LIG_ID_MVTO_ADM = 0, SITUACAO_REPASSE = 'A'
		WHERE LIG_ID_ORDEM_ADM = :c AND REPASSAR = 'S' AND COALESCE(SITUACAO_REPASSE, 'A') <> 'F'`, { c }, transaction);
}

/** Liga os itens escolhidos (só se ainda estiverem livres). */
async function ligar(c, escolhidos, transaction) {
	for (const chave of ['garantidos', 'decimos', 'recebidos', 'decimo_todos']) {
		for (const i of escolhidos[chave]) {
			const [, meta] = await executar(`UPDATE locacao_ct_receb SET LIG_ID_ORDEM_CONTRATO_ADM = :c
				WHERE LIG_CODIGO_CT_RECEB = :t AND LIG_ID_MVTO_LOCA = :m AND COALESCE(LIG_ID_ORDEM_CONTRATO_ADM, 0) = 0`, { c, t: i.titulo, m: i.mvto }, transaction);
			if (!afetadas(meta)) {
				// Aluguel garantido sem a ligação pelo título (o título está só no movimento): liga pelo movimento
				const [, meta2] = await executar(`UPDATE locacao_ct_receb SET LIG_ID_ORDEM_CONTRATO_ADM = :c
					WHERE LIG_ID_MVTO_LOCA = :m AND COALESCE(LIG_CODIGO_CT_RECEB, 0) = 0 AND COALESCE(LIG_ID_ORDEM_CONTRATO_ADM, 0) = 0`, { c, m: i.mvto }, transaction);
				if (chave !== 'garantidos' || !afetadas(meta2)) throw emUso(TIPOS[chave].rotulo);
			}
			await executar(`UPDATE mvto_locacoes SET LIG_ID_ORDEM_ADM = :c, LIG_CODIGO_CT_RECEB = IF(COALESCE(LIG_CODIGO_CT_RECEB, 0) = 0, :t, LIG_CODIGO_CT_RECEB)
				WHERE ID_CONTROLE = :m`, { c, t: i.titulo, m: i.mvto }, transaction);
		}
	}
	const extras = escolhidos.extras.map((i) => Number(i.id));
	if (extras.length) {
		const [, meta] = await executar('UPDATE contrato_adm_extras SET LIG_ID_ORDEM_ADM = :c WHERE ID_CONTROLE IN (:ids) AND COALESCE(LIG_ID_ORDEM_ADM, 0) = 0', { c, ids: extras }, transaction);
		if (afetadas(meta) !== extras.length) throw emUso(TIPOS.extras.rotulo);
	}
	for (const chave of ['luvas', 'cancelados']) {
		const ids = escolhidos[chave].map((i) => i.mvto);
		if (!ids.length) continue;
		const [, meta] = await executar('UPDATE mvto_locacoes SET LIG_ID_ORDEM_ADM = :c WHERE ID_CONTROLE IN (:ids) AND COALESCE(LIG_ID_ORDEM_ADM, 0) = 0', { c, ids }, transaction);
		if (afetadas(meta) !== ids.length) throw emUso(TIPOS[chave].rotulo);
	}
	for (const i of escolhidos.faturloja) {
		const [, meta] = await executar(`UPDATE mvto_locacoes SET LIG_ID_ORDEM_ADM = :c,
			LIG_CODIGO_CT_RECEB = IF(COALESCE(LIG_CODIGO_CT_RECEB, 0) = 0, :t, LIG_CODIGO_CT_RECEB),
			DATA_REFER = CONCAT(LPAD(COMPETENCIA, 2, '0'), '/', LPAD(EXERCICIO, 4, '0'))
			WHERE ID_CONTROLE = :m AND COALESCE(LIG_ID_ORDEM_ADM, 0) = 0`, { c, t: i.titulo || 0, m: i.mvto }, transaction);
		if (!afetadas(meta)) throw emUso(TIPOS.faturloja.rotulo);
		await executar('UPDATE locacao_ct_receb SET LIG_ID_ORDEM_CONTRATO_ADM = :c WHERE LIG_ID_MVTO_LOCA = :m AND COALESCE(LIG_ID_ORDEM_CONTRATO_ADM, 0) = 0',
			{ c, m: i.mvto }, transaction);
	}
	for (const i of escolhidos.repasse_extras) {
		const [, meta] = await executar('UPDATE mvto_locacoes SET LIG_ID_ORDEM_ADM = :c, PERC_TAXA_ADM = :perc WHERE ID_CONTROLE = :m AND COALESCE(LIG_ID_ORDEM_ADM, 0) = 0',
			{ c, perc: Number(i.perc_taxa_adm) || 0, m: i.mvto }, transaction);
		if (!afetadas(meta)) throw emUso(TIPOS.repasse_extras.rotulo);
	}
}

const chavesItens = (itens) => Object.fromEntries(CHAVES_TIPOS.map((c) => [c, (itens[c] || []).map((i) => `${i.id}:${c === 'repasse_extras' ? Number(i.perc_taxa_adm) || 0 : ''}`).sort().join(',')]));

/**
 * Grava a ordem (inclusão sem `id`, alteração com `id`) numa transação: 1) ordem; 2) proprietários do filtro;
 * 3) desliga os itens não repassados e liga os escolhidos (em prévia com os itens mudados: apaga o movimento e as
 * pré-notas da prévia e volta a ordem para "Em aberto"). Devolve { antes, depois, avisos }.
 */
async function gravar(id, corpo = {}, { filtroFilial = '', liberada } = {}) {
	const codigoAntes = id ? codigoReal(id) : 0;
	const antes = codigoAntes ? await lerCompleto(codigoAntes, filtroFilial) : null;
	if (antes && (antes.situacao === 'F' || antes.situacao === 'C')) {
		throw new ErroOrdem('em_uso', `A ordem ${antes.codigo} está ${antes.situacao === 'F' ? 'faturada' : 'cancelada'} e não pode ser alterada.${antes.situacao === 'F' ? ' Para mudar, estorne o faturamento (Mais ações > Estornar).' : ''}`);
	}
	const { d, escolhidos, avisos } = await validar(corpo, { antes });
	const itensMudaram = !antes || JSON.stringify(chavesItens(antes)) !== JSON.stringify(chavesItens(escolhidos));
	const desfazerPrevia = !!antes && antes.situacao === 'P' && itensMudaram;
	if (desfazerPrevia) {
		const [comNota] = await consultar('SELECT COUNT(*) n FROM prenota_servico WHERE LIG_ID_ORDEM_ADM = :c AND LIG_CODIGO_NF > 0', { c: antes.numero });
		if (Number(comNota.n)) throw new ErroOrdem('em_uso', `A ordem ${antes.codigo} já tem NFS-e gerada na prévia: os itens não podem ser mudados aqui. Use o MaestriaTech desktop.`);
	}

	const valores = {
		filial: d.filial, descricao: d.descricao, inicio: d.inicio || SEM_DATA, fim: d.fim, plano: d.plano_financeiro, referencia: d.data_refer_fatur,
		lancamento: d.data_lancamento, vencimento: d.data_vencimento, tipo: d.tipo_recebimento, centro: d.centro_custo, ordemLocacao: d.ordem_locacao,
		inativos: d.inativos, hoje: hoje(), ...Object.fromEntries(CHAVES_TIPOS.map((c) => [TIPOS[c].opcao, d[TIPOS[c].opcao]])),
	};
	const colunasOpcoes = CHAVES_TIPOS.map((c) => TIPOS[c].coluna);
	const codigo = await principal.transaction(async (transaction) => {
		let c = codigoAntes;
		if (!c) {
			const [novo] = await principal.query(`INSERT INTO ordens_contrato_adm (DESCRICAO, TOTAL_VALOR, LIG_ID_FILIAL, FILTRO_ID_FILIAL, DATA_PGTO_INICIAL,
				DATA_PGTO_FINAL, LIG_ID_PLANO_FINANCEIRO, SITUACAO, DATA_REFER_FATUR, DATA_LANCAMENTO, DATA_VENCIMENTO, LIG_ID_TIPO_RECEBIMENTO,
				LIG_ID_CENTROCUSTO, FILTRO_ORDEM_LOCACAO, CONSIDERAR_CONTRATOS_INATIVOS, DATA_CADASTRO, DATA_ALTERACAO, ${colunasOpcoes.join(', ')})
				VALUES (:descricao, 0, :filial, :filial, :inicio, :fim, :plano, 'A', :referencia, :lancamento, :vencimento, :tipo, :centro, :ordemLocacao,
				:inativos, :hoje, :hoje, ${CHAVES_TIPOS.map((ch) => `:${TIPOS[ch].opcao}`).join(', ')})`, { replacements: valores, type: QueryTypes.INSERT, transaction });
			c = Number(novo) || 0;
			if (!c) throw new Error('A ordem não recebeu número.');
		} else {
			await executar(`UPDATE ordens_contrato_adm SET DESCRICAO = :descricao, LIG_ID_FILIAL = :filial, FILTRO_ID_FILIAL = :filial,
				DATA_PGTO_INICIAL = :inicio, DATA_PGTO_FINAL = :fim, LIG_ID_PLANO_FINANCEIRO = :plano, DATA_REFER_FATUR = :referencia,
				DATA_LANCAMENTO = :lancamento, DATA_VENCIMENTO = :vencimento, LIG_ID_TIPO_RECEBIMENTO = :tipo, LIG_ID_CENTROCUSTO = :centro,
				FILTRO_ORDEM_LOCACAO = :ordemLocacao, CONSIDERAR_CONTRATOS_INATIVOS = :inativos, DATA_ALTERACAO = :hoje,
				${CHAVES_TIPOS.map((ch) => `${TIPOS[ch].coluna} = :${TIPOS[ch].opcao}`).join(', ')}
				${desfazerPrevia ? ", SITUACAO = 'A', TOTAL_VALOR = 0, DATA_FATURAMENTO = NULL" : ''}
				WHERE ID_ORDEM = :codigo AND COALESCE(SITUACAO, 'A') IN ('A', 'P')`, { ...valores, codigo: c }, transaction);
		}
		// Proprietários do filtro (depois da ordem: a tabela tem chave estrangeira para ela)
		await executar('DELETE FROM ordens_contrato_adm_filtro WHERE LIG_ID_ORDEM = :c', { c }, transaction);
		for (const proprietario of d.proprietarios) {
			await executar('INSERT INTO ordens_contrato_adm_filtro (LIG_ID_ORDEM, LIG_ID_PROPRIETARIO) VALUES (:c, :proprietario)', { c, proprietario }, transaction);
		}
		if (desfazerPrevia) {
			// A prévia deixa de valer: apaga o movimento e as pré-notas não definitivos (sem nota)
			await executar("DELETE FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_ADM = :c AND COALESCE(DEFINITIVO, 'N') <> 'S'", { c }, transaction);
			await executar("DELETE FROM prenota_servico WHERE LIG_ID_ORDEM_ADM = :c AND COALESCE(DEFINITIVO, 'N') <> 'S' AND COALESCE(LIG_CODIGO_NF, 0) = 0", { c }, transaction);
			await executar('UPDATE locacao_ct_receb SET LIG_ID_MVTO_REPASSE = 0 WHERE LIG_ID_ORDEM_CONTRATO_ADM = :c', { c }, transaction);
		}
		if (itensMudaram) {
			await desligar(c, transaction);
			await ligar(c, escolhidos, transaction);
		}
		return c;
	});
	if (desfazerPrevia) avisos.unshift('A ordem estava em prévia e os itens mudaram: a prévia foi desfeita e a ordem voltou para "Em aberto". Faça a prévia de novo.');
	return { antes, depois: await lerCompleto(codigo), avisos };
}

// ---------------------------------------------------------------- exclusão

/** O que impede excluir cada ordem (faturada, movimento definitivo, pré-nota com nota, títulos a pagar). */
async function impedimentos(ordens) {
	const codigos = ordens.map((o) => o.numero);
	const contar = async (sql) => new Map((await consultar(sql, { codigos })).map((l) => [Number(l.o), Number(l.n) || 0]));
	const [definitivo, notas, pagar] = await Promise.all([
		contar("SELECT LIG_ID_ORDEM_ADM o, COUNT(*) n FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_ADM IN (:codigos) AND DEFINITIVO = 'S' GROUP BY 1"),
		contar('SELECT LIG_ID_ORDEM_ADM o, COUNT(*) n FROM prenota_servico WHERE LIG_ID_ORDEM_ADM IN (:codigos) AND LIG_CODIGO_NF > 0 GROUP BY 1'),
		contar('SELECT LIG_ID_ORDEM_ADM o, COUNT(DISTINCT LIG_CODIGO_CT_PAGAR) n FROM contrato_adm_ct_pagar WHERE LIG_ID_ORDEM_ADM IN (:codigos) AND LIG_CODIGO_CT_PAGAR > 0 GROUP BY 1'),
	]);
	return ordens.map((o) => {
		const usos = [];
		if (o.situacao === 'F') usos.push('já foi faturada (estorne o faturamento antes)');
		if (definitivo.get(o.numero)) usos.push(`tem ${definitivo.get(o.numero)} lançamento(s) de repasse definitivo`);
		if (notas.get(o.numero)) usos.push(`tem ${notas.get(o.numero)} NFS-e gerada(s)`);
		if (pagar.get(o.numero)) usos.push(`tem ${pagar.get(o.numero)} título(s) gerado(s) no contas a pagar`);
		return { ordem: o, usos };
	});
}

const descrever = (o) => `${o.descricao}${o.mes_referencia ? ` (${o.mes_referencia})` : ''}`;

/** Exclui as ordens informadas, tudo ou nada (409 com o que impede), como o btnExcluirClick do desktop. */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set((Array.isArray(ids) ? ids : String(ids ?? '').split(',')).map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw invalido(['Informe as ordens a excluir.']);
	if (codigos.length > 500) throw invalido(['No máximo 500 ordens por vez.']);
	const ordens = (await Promise.all(codigos.map((c) => ler(c, filtroFilial)))).filter(Boolean);
	const achadas = new Set(ordens.map((o) => o.numero));
	const faltando = codigos.filter((c) => !achadas.has(c));
	if (faltando.length) throw new ErroOrdem('nao_encontrado', `Ordem(ns) não encontrada(s): ${faltando.map(codificar).join(', ')}. Nada foi excluído.`);

	const bloqueados = (await impedimentos(ordens)).filter((i) => i.usos.length).map((i) => ({
		codigo: i.ordem.codigo, nome: `Ordem ${i.ordem.codigo} - ${i.ordem.descricao}`, usos: i.usos,
	}));
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroOrdem('em_uso', `Nenhuma ordem foi excluída. Não podem ser excluídas: ${lista}. Desmarque essas ordens e exclua as demais.`, { bloqueados });
	}
	const completas = await Promise.all(ordens.map((o) => lerCompleto(o.numero)));
	await principal.transaction(async (transaction) => {
		const r = { codigos };
		await executar("DELETE FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_ADM IN (:codigos) AND COALESCE(DEFINITIVO, 'N') <> 'S'", r, transaction);
		await executar("UPDATE contrato_adm_extras SET SITUACAO = 'A', LIG_ID_MVTO_ADM = 0, LIG_ID_ORDEM_ADM = 0 WHERE LIG_ID_ORDEM_ADM IN (:codigos)", r, transaction);
		await executar("UPDATE locacao_ct_receb SET LIG_ID_ORDEM_CONTRATO_ADM = 0, LIG_ID_MVTO_REPASSE = 0, SITUACAO_REPASSE = 'A' WHERE LIG_ID_ORDEM_CONTRATO_ADM IN (:codigos)", r, transaction);
		await executar("UPDATE locacao_parcelas SET SITUACAO_REPASSE = 'A', LIG_ID_MVTO_ADM = 0, LIG_ID_ORDEM_ADM = 0 WHERE LIG_ID_ORDEM_ADM IN (:codigos)", r, transaction);
		await executar(`UPDATE locacao_faturloja SET SITUACAO_REPASSE = 'A' WHERE LIG_ID_MVTO_LOCA IN (SELECT ID_CONTROLE FROM mvto_locacoes
			WHERE TIPO_LANCAMENTO IN ('FT', 'F') AND REPASSAR = 'S' AND LIG_ID_ORDEM_ADM IN (:codigos))`, r, transaction);
		await executar(`UPDATE locacao_extras SET SITUACAO_REPASSE = 'A' WHERE LIG_ID_MVTO_LOCA IN (SELECT ID_CONTROLE FROM mvto_locacoes
			WHERE TIPO_LANCAMENTO IN ('EX', 'E') AND REPASSAR = 'S' AND LIG_ID_ORDEM_ADM IN (:codigos))`, r, transaction);
		await executar("UPDATE mvto_locacoes SET SITUACAO_REPASSE = 'A', LIG_ID_ORDEM_ADM = 0, LIG_ID_MVTO_ADM = 0 WHERE LIG_ID_ORDEM_ADM IN (:codigos)", r, transaction);
		await executar('DELETE FROM ordens_contrato_adm_filtro WHERE LIG_ID_ORDEM IN (:codigos)', r, transaction);
		await executar("DELETE FROM prenota_servico WHERE LIG_ID_ORDEM_ADM IN (:codigos) AND COALESCE(DEFINITIVO, 'N') <> 'S'", r, transaction);
		await executar("DELETE FROM ordens_contrato_adm WHERE ID_ORDEM IN (:codigos) AND COALESCE(SITUACAO, 'A') <> 'F'", r, transaction);
	});
	return completas;
}

// ---------------------------------------------------------------- consultas (Mais ações, visualização e prévia)

/** Itens de um tipo ligados à ordem. */
async function itensDoTipo(chave, id, filtroFilial = '') {
	const ordem = await lerOuFalhar(codigoReal(id), filtroFilial);
	const itens = await itensDaOrdem(ordem);
	const lista = itens[chave] || [];
	return { data: lista, total: lista.length, valor: totalizar({ [chave]: lista })[chave] };
}

/** Movimento do repasse gerado pela ordem (mvto_contrato_adm), por proprietário e tipo de lançamento. */
const TIPOS_MOVIMENTO = {
	RA: 'Repasse do aluguel', TA: 'Taxa de administração', IR: 'IR do proprietário', EX: 'Extra', OU: 'Outros', RE: 'Repasse de extra', REE: 'Repasse de extra',
	RF: 'Repasse do faturamento de loja', RFF: 'Repasse do faturamento de loja', RR: 'Repasse de Res Sperata', RRR: 'Repasse de Res Sperata',
};
async function movimento(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const linhas = await consultar(`SELECT M.LIG_ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_nome, TRIM(F.NOME_FANTASIA) proprietario_fantasia,
		M.TIPO_LANCAMENTO tipo, M.DEB_CRE deb_cre, COUNT(*) qtd, SUM(M.VALOR) valor, MAX(M.DEFINITIVO = 'S') definitivo
		FROM mvto_contrato_adm M LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = M.LIG_ID_PROPRIETARIO
		WHERE M.LIG_ID_ORDEM_ADM = :codigo GROUP BY M.LIG_ID_PROPRIETARIO, F.RAZAO_SOCIAL, F.NOME_FANTASIA, M.TIPO_LANCAMENTO, M.DEB_CRE
		ORDER BY F.RAZAO_SOCIAL, M.TIPO_LANCAMENTO`, { codigo });
	const data = linhas.map((l) => ({
		proprietario: n(l.proprietario), proprietario_nome: l.proprietario_nome || '', proprietario_fantasia: l.proprietario_fantasia || '',
		tipo: l.tipo, tipo_nome: TIPOS_MOVIMENTO[l.tipo] || l.tipo, deb_cre: l.deb_cre === 'C' ? 'C' : 'D', qtd: n(l.qtd), valor: centavos(l.valor),
		definitivo: Number(l.definitivo) ? 'S' : 'N',
	}));
	return { data, total: data.length };
}

/** Pré-notas de serviço da ordem (taxa de administração por proprietário) e a NFS-e de cada uma. */
async function prenotas(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const linhas = await consultar(`SELECT P.ID id, P.LIG_ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_nome, P.TOTAL_SERVICO total_servico,
		P.TOTAL_ALUGUEL total_aluguel, P.TOTAL_REPASSE total_repasse, P.TOTAL_IR_PROP total_ir, P.DEFINITIVO definitivo, P.LIG_CODIGO_NF nota,
		N.NUMERO_NFSE numero_nfse, N.SITUACAO_NFSE situacao_nfse
		FROM prenota_servico P LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = P.LIG_ID_PROPRIETARIO
		LEFT JOIN cad_nf N ON N.CODIGO = P.LIG_CODIGO_NF
		WHERE P.LIG_ID_ORDEM_ADM = :codigo ORDER BY F.RAZAO_SOCIAL`, { codigo });
	const SITUACOES_NFSE = { A: 'Autorizada', N: 'Não transmitida', R: 'Rejeitada', C: 'Cancelada', D: 'Denegada', P: 'Pendente' };
	const data = linhas.map((l) => ({
		id: n(l.id), proprietario: n(l.proprietario), proprietario_nome: l.proprietario_nome || '', total_servico: centavos(l.total_servico),
		total_aluguel: centavos(l.total_aluguel), total_repasse: centavos(l.total_repasse), total_ir: centavos(l.total_ir), definitivo: l.definitivo === 'S' ? 'S' : 'N',
		nota: n(l.nota), numero_nfse: l.numero_nfse || '', situacao_nfse: l.situacao_nfse || '', situacao_nfse_nome: SITUACOES_NFSE[l.situacao_nfse] || (n(l.nota) ? '' : 'Sem nota'),
	}));
	return { data, total: data.length };
}

/** Títulos do contas a pagar (e a receber do saldo negativo) gerados pela ordem. */
async function titulos(id, filtroFilial = '') {
	const codigo = codigoReal(id);
	await lerOuFalhar(codigo, filtroFilial);
	const linhas = await consultar(`SELECT DISTINCT P.CODIGO codigo, 'P' tipo, TRIM(P.DOCUMENTO) documento, P.FORNECEDOR pessoa, TRIM(F.RAZAO_SOCIAL) pessoa_nome,
		${dataSql('P.VENCIMENTO')} vencimento, P.VALOR valor, COALESCE(P.VALOR_PAGO, 0) valor_pago, ${dataSql('P.DATA_PGTO')} data_pgto,
		IF(COALESCE(P.AGRUP_DESTINO, 0) > 0, 'S', 'N') agrupado
		FROM contrato_adm_ct_pagar L JOIN ${financeiro()}.ct_pagar P ON P.CODIGO = L.LIG_CODIGO_CT_PAGAR
		LEFT JOIN ${publico()}.cad_forn F ON F.CODIGO = P.FORNECEDOR
		WHERE L.LIG_ID_ORDEM_ADM = :codigo AND L.LIG_CODIGO_CT_PAGAR > 0
		UNION
		SELECT DISTINCT R.CODIGO, 'R', TRIM(R.DOCUMENTO), R.CLIENTE, TRIM(C.NOME), ${dataSql('R.VENCIMENTO')}, R.VALOR, COALESCE(R.VALOR_PAGO, 0), ${dataSql('R.DATA_PGTO')},
		IF(COALESCE(R.AGRUP_DESTINO, 0) > 0, 'S', 'N')
		FROM contrato_adm_ct_pagar L JOIN ${financeiro()}.ct_receb R ON R.CODIGO = L.LIG_CODIGO_CT_RECEB_GERADOR
		LEFT JOIN ${publico()}.cad_clie C ON C.CODIGO = R.CLIENTE
		WHERE L.LIG_ID_ORDEM_ADM = :codigo AND COALESCE(L.LIG_CODIGO_CT_PAGAR, 0) = 0 AND L.LIG_CODIGO_CT_RECEB_GERADOR > 0
		ORDER BY 6, 1`, { codigo });
	const data = linhas.map((t) => {
		const valor = centavos(t.valor);
		const pago = centavos(t.valor_pago);
		const situacao = pago > 0 && pago >= valor - 0.005 ? 'Pago' : pago > 0 ? 'Pago em parte' : (t.vencimento && t.vencimento < hoje() ? 'Vencido' : 'Em aberto');
		return {
			codigo: n(t.codigo), tipo: t.tipo, tipo_nome: t.tipo === 'P' ? 'A pagar' : 'A receber (saldo negativo)', documento: t.documento || '',
			pessoa: n(t.pessoa), pessoa_nome: t.pessoa_nome || '', vencimento: t.vencimento || '', valor, valor_pago: pago, data_pgto: t.data_pgto || '',
			agrupado: t.agrupado, situacao_nome: situacao,
		};
	});
	return { data, total: data.length, valor: centavos(data.filter((t) => t.tipo === 'P').reduce((s, t) => s + t.valor, 0)) };
}

/**
 * Resumo para a prévia da listagem: cabeçalho, quantidades e somas por tipo de item, proprietários do filtro,
 * movimento gerado, pré-notas e títulos (bloqueado sem a permissão do contas a pagar).
 */
async function resumo(id, filtroFilial = '', { verTitulos = true, avisoTitulos = '' } = {}) {
	const ordem = await lerOuFalhar(codigoReal(id), filtroFilial);
	const itens = await itensDaOrdem(ordem);
	const totais = totalizar(itens);
	const porTipo = Object.fromEntries(CHAVES_TIPOS.map((c) => [c, { qtd: itens[c].length, valor: totais[c] }]));
	const codigo = ordem.numero;
	const [[mov], [notas], titulosLista] = await Promise.all([
		consultar(`SELECT COUNT(*) qtd, SUM(DEFINITIVO = 'S') definitivos, SUM(IF(TIPO_LANCAMENTO IN ('IR'), VALOR, 0)) ir,
			SUM(IF(TIPO_LANCAMENTO = 'TA', VALOR, 0)) taxa FROM mvto_contrato_adm WHERE LIG_ID_ORDEM_ADM = :codigo`, { codigo }),
		consultar('SELECT COUNT(*) qtd, SUM(LIG_CODIGO_NF > 0) com_nota FROM prenota_servico WHERE LIG_ID_ORDEM_ADM = :codigo', { codigo }),
		verTitulos ? titulos(codigo) : Promise.resolve(null),
	]);
	return {
		...ordem,
		itens: porTipo,
		totais,
		movimento: { qtd: n(mov.qtd), definitivos: n(mov.definitivos), ir: centavos(mov.ir), taxa: centavos(mov.taxa) },
		prenotas: { qtd: n(notas.qtd), com_nota: n(notas.com_nota) },
		titulos: verTitulos
			? {
				qtd: titulosLista.data.filter((t) => t.tipo === 'P').length,
				valor: titulosLista.valor,
				pagos: titulosLista.data.filter((t) => t.tipo === 'P' && t.situacao_nome === 'Pago').length,
			}
			: { bloqueado: true, mensagem: avisoTitulos },
	};
}

module.exports = {
	ErroOrdem, TIPOS, CHAVES_TIPOS, listar, ler, lerOuFalhar, lerCompleto, filtrar, gravar, excluir, resumo, opcoes, titulos, movimento, prenotas,
	itensDoTipo, proprietariosDaOrdem, descrever, codigoReal, br, fmt,
};
