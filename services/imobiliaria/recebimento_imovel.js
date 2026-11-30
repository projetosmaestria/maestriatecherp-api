const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/recebimento_imovel_filtros');

/*
 * Imobiliária > Relatórios gerenciais > Recebimentos por imóvel (SAX desktop: IMOBILIARIA/forms_relatorio/
 * u_relRecebimentoPorImovel.pas e o ScriptText de RELATORIO/arquivos_de_relatorio/relatorioRecebimentoPorImovel.fr3 —
 * versão do develop corrigida no commit cfa184c9c). Só regras, sem HTTP.
 *
 * Os títulos a receber de aluguel: financeiro.ct_receb ligado ao movimento da locação (locacao_ct_receb + mvto_locacoes),
 * sem os títulos de baixa parcial (R.PARCIAL = 'N'). Uma linha por título (GROUP BY R.CODIGO); agrupado por proprietário,
 * uma linha por título e proprietário (o título de dois proprietários aparece nos dois grupos, como no desktop). Filtros do
 * desktop: empresa, imóvel, locatário, proprietário (da ligação do título ou do movimento), tipo de data (lançamento,
 * pagamento ou vencimento) e período (obrigatório), pagos (VALOR_PAGO > 0) ou pendentes (= 0), situação do recebimento
 * (descontado, cartório, caução, perdido), tipo de loja (própria/administrada, do tipo de administração do imóvel) e
 * "não repassados" (aluguel a repassar — M.REPASSAR = 'S' — sem lançamento DEFINITIVO de ordem de repasse gerado pelo
 * título). Ordem do relatório: o grupo (nome e código), a data escolhida e o documento.
 *
 * O proprietário da linha é o da ligação do título (LR.LIG_ID_PROPRIETARIO) ou, quando a ligação não o tem (0), o do
 * movimento (M.LIG_ID_PROPRIETARIO) — o mesmo critério do filtro por proprietário do desktop.
 *
 * Empresas liberadas ao usuário (Colaboradores > Liberação de filial): título de empresa não liberada não aparece (404).
 */

class ErroRecebimento extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const t = (v) => (v === undefined || v === null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v)).trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((x) => x > 0))];
const nomeValido = (v) => (/[\p{L}\p{N}]/u.test(t(v)) ? t(v) : '');
const dataSql = filtros.dataSql;

// Proprietário da ligação do título ou, sem ele, o do movimento
const PROPRIETARIO = 'COALESCE(NULLIF(LR.LIG_ID_PROPRIETARIO, 0), M.LIG_ID_PROPRIETARIO, 0)';

const TIPOS_DATA = { lancamento: 'R.DATA_LANCAMENTO', pagamento: 'R.DATA_PGTO', vencimento: 'R.VENCIMENTO' };
const ROTULOS_DATA = { lancamento: 'Lançamento', pagamento: 'Pagamento', vencimento: 'Vencimento' };
const AGRUPAMENTOS = {
	nenhum: { rotulo: 'Não agrupar', ordem: [] },
	imovel: { rotulo: 'Imóvel', ordem: ['B.NUMERO', 'X.imovel'] },
	proprietario: { rotulo: 'Proprietário', ordem: ['F.RAZAO_SOCIAL', 'X.proprietario'] },
	locatario: { rotulo: 'Locatário', ordem: ['C.NOME', 'R.CLIENTE'] },
};
const PAGAMENTOS = { todos: '', pagos: 'R.VALOR_PAGO > 0', pendentes: 'R.VALOR_PAGO = 0' };
const SITUACOES = {
	todos: '', descontado: 'R.DATA_DESCONTO > 0', cartorio: 'R.CARTORIO > 0', caucao: 'R.CAUCAO > 0', perdido: 'R.INADIMPLENCIA > 0',
};
const ROTULOS_SITUACAO = { descontado: 'Descontados', cartorio: 'Em cartório', caucao: 'Em caução', perdido: 'Perdidos' };
const TIPOS_LOJA = { todos: '', propria: 'P', administrada: 'A' };
const TIPOS_ADM = { P: 'Própria', A: 'Administrada' };
const SITUACOES_REPASSE = { A: 'Em aberto', P: 'Em ordem de repasse', F: 'Repassado', C: 'Cancelado' };
const TIPOS_LANCAMENTO = {
	P: 'Aluguel', F: 'Faturamento de loja', FT: 'Faturamento de loja', IR: 'Imposto de renda', E: 'Lançamento extra', EX: 'Lançamento extra',
	D: 'Desconto', R: 'Res sperata', O: 'Outros', X: 'Outros',
};

const escolha = (mapa, valor, padrao) => (Object.prototype.hasOwnProperty.call(mapa, valor) ? valor : padrao);
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Opções lidas da requisição, com os padrões do desktop. */
function opcoes(q = {}) {
	return {
		tipoData: escolha(TIPOS_DATA, q.tipo_data, 'vencimento'),
		ordemData: escolha(TIPOS_DATA, q.ordem_data, escolha(TIPOS_DATA, q.tipo_data, 'vencimento')),
		agrupar: escolha(AGRUPAMENTOS, q.agrupar, 'nenhum'),
		pagamento: escolha(PAGAMENTOS, q.pagamento, 'todos'),
		situacao: escolha(SITUACOES, q.situacao, 'todos'),
		tipoLoja: escolha(TIPOS_LOJA, q.tipo_loja, 'todos'),
		naoRepassados: ['S', 's', '1', 'true', true, 1].includes(q.nao_repassados),
	};
}

/** Período obrigatório e em ordem, como o desktop. ErroRecebimento 'invalido' (422) se não. */
function periodo(q = {}) {
	const inicio = String(q.data_inicio || '').slice(0, 10);
	const fim = String(q.data_fim || '').slice(0, 10);
	if (!dataValida(inicio) || !dataValida(fim)) throw new ErroRecebimento('invalido', 'Informe a data inicial e a data final.', { erros: ['periodo'] });
	if (fim < inicio) throw new ErroRecebimento('invalido', 'A data final deve ser igual ou posterior à data inicial.', { erros: ['periodo'] });
	return { inicio, fim };
}

/**
 * Consulta interna (apelido X na listagem): os títulos com os filtros do desktop, agrupados por título (ou por título e
 * proprietário). `semPeriodo`: para ler um título pelo código (prévia), sem exigir o período.
 */
function consultaInterna(q = {}, { acesso = {}, semPeriodo = false } = {}) {
	const o = opcoes(q);
	const where = ['R.CODIGO <> 0', "R.PARCIAL = 'N'"];
	const repl = {};
	if (Array.isArray(acesso.filiais)) where.push(acesso.filiais.length ? `R.FILIAL IN (${acesso.filiais.map(n).join(',')})` : '1 = 0');
	if (inteiro(q.filial)) { where.push('R.FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (TIPOS_LOJA[o.tipoLoja]) { where.push('TP.TIPOADM = :tipoAdm'); repl.tipoAdm = TIPOS_LOJA[o.tipoLoja]; }
	if (inteiro(q.proprietario)) {
		where.push('(LR.LIG_ID_PROPRIETARIO = :proprietario OR M.LIG_ID_PROPRIETARIO = :proprietario)');
		repl.proprietario = inteiro(q.proprietario);
	}
	if (inteiro(q.imovel)) { where.push('M.LIG_ID_IMOVEL = :imovel'); repl.imovel = inteiro(q.imovel); }
	if (inteiro(q.locatario)) { where.push('R.CLIENTE = :locatario'); repl.locatario = inteiro(q.locatario); }
	if (!semPeriodo) {
		const p = periodo(q);
		where.push(`${TIPOS_DATA[o.tipoData]} BETWEEN :inicio AND :fim`);
		Object.assign(repl, p);
	}
	if (PAGAMENTOS[o.pagamento]) where.push(PAGAMENTOS[o.pagamento]);
	if (SITUACOES[o.situacao]) where.push(`(${SITUACOES[o.situacao]})`);
	if (o.naoRepassados) {
		where.push("M.REPASSAR = 'S'");
		where.push("NOT EXISTS (SELECT 1 FROM mvto_contrato_adm MO WHERE MO.LIG_CODIGO_CT_RECEB_GERADOR = R.CODIGO AND MO.DEFINITIVO = 'S')");
	}
	if (q.ids !== undefined && q.ids !== '') {
		const ids = listaIds(q.ids);
		where.push(ids.length ? `R.CODIGO IN (${ids.join(',')})` : '1 = 0');
	}
	const porProprietario = o.agrupar === 'proprietario';
	const sql = `SELECT R.CODIGO codigo, ${porProprietario ? PROPRIETARIO : `MIN(${PROPRIETARIO})`} proprietario,
			(SELECT COUNT(DISTINCT COALESCE(NULLIF(L2.LIG_ID_PROPRIETARIO, 0), M2.LIG_ID_PROPRIETARIO, 0)) FROM locacao_ct_receb L2
				JOIN mvto_locacoes M2 ON M2.ID_CONTROLE = L2.LIG_ID_MVTO_LOCA WHERE L2.LIG_CODIGO_CT_RECEB = R.CODIGO) proprietarios,
			MIN(M.LIG_ID_IMOVEL) imovel, MIN(M.LIG_ID_LOCACAO) locacao, MAX(LR.LIG_ID_ORDEM_CONTRATO_ADM) ordem, MAX(TP.TIPOADM) tipo_adm,
			MAX(M.REPASSAR) repassar
		FROM ${filtros.financeiro()}.ct_receb R
		JOIN locacao_ct_receb LR ON LR.LIG_CODIGO_CT_RECEB = R.CODIGO
		JOIN mvto_locacoes M ON M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA
		LEFT JOIN boxes BO ON BO.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
		LEFT JOIN box_tipoadmin TP ON TP.ID_TIPO = BO.LIG_ID_TIPOADMIN
		WHERE ${where.join(' AND ')}
		GROUP BY R.CODIGO${porProprietario ? `, ${PROPRIETARIO}` : ''}`;
	return { sql, repl, opcoes: o };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Listagem
 * ------------------------------------------------------------------------------------------------------------- */

const CAMPOS = () => `R.CODIGO codigo, X.proprietario proprietario, X.proprietarios proprietarios, X.imovel imovel, X.locacao locacao,
	X.ordem ordem_repasse, X.tipo_adm tipo_adm, X.repassar repassar, R.FILIAL filial, ${filtros.SQL.empresa()} empresa_nome,
	TRIM(R.DOCUMENTO) documento, R.PARCELA parcela, TRIM(R.NUM_BLOQUETO) num_bloqueto,
	R.CLIENTE locatario, TRIM(C.NOME) locatario_razao, TRIM(C.APELIDO) locatario_apelido, TRIM(C.CPF) locatario_documento,
	TRIM(F.RAZAO_SOCIAL) proprietario_razao, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_documento,
	TRIM(B.NUMERO) imovel_nome, R.VALOR valor, R.JUROS juros, R.VALOR_MULTA multa, R.DESCONTO desconto, R.VALOR_PAGO valor_pago,
	${dataSql('R.DATA_LANCAMENTO')} data_lancamento, ${dataSql('R.VENCIMENTO')} vencimento, ${dataSql('R.DATA_PGTO')} data_pagamento,
	${filtros.SQL.descontado()} descontado, ${filtros.SQL.cartorio()} cartorio, ${filtros.SQL.caucao()} caucao, ${filtros.SQL.perdido()} perdido,
	${filtros.SQL.repassado()} repassado`;

function normalizar(r, agrupar = 'nenhum') {
	const filial = n(r.filial);
	const linha = {
		id: n(r.codigo), codigo: n(r.codigo), filial, empresa_nome: filial ? t(r.empresa_nome) || `Empresa ${filial}` : '',
		documento: t(r.documento), parcela: n(r.parcela), num_bloqueto: t(r.num_bloqueto),
		locatario: n(r.locatario),
		locatario_nome: nomeValido(r.locatario_razao) || nomeValido(r.locatario_apelido) || (n(r.locatario) ? `Cliente ${n(r.locatario)}` : ''),
		locatario_apelido: nomeValido(r.locatario_apelido), locatario_documento: t(r.locatario_documento),
		proprietario: n(r.proprietario), proprietarios: n(r.proprietarios),
		proprietario_nome: nomeValido(r.proprietario_razao) || nomeValido(r.proprietario_fantasia) || (n(r.proprietario) ? `Fornecedor ${n(r.proprietario)}` : ''),
		proprietario_fantasia: nomeValido(r.proprietario_fantasia), proprietario_documento: t(r.proprietario_documento),
		imovel: n(r.imovel), imovel_nome: t(r.imovel_nome), locacao: n(r.locacao),
		tipo_loja: t(r.tipo_adm), tipo_loja_texto: TIPOS_ADM[t(r.tipo_adm)] || '',
		ordem_repasse: n(r.ordem_repasse), repassar: t(r.repassar) === 'S' ? 'S' : 'N', repassado: t(r.repassado) === 'S' ? 'S' : 'N',
		valor: centavos(r.valor), juros: centavos(r.juros), multa: centavos(r.multa), desconto: centavos(r.desconto), valor_pago: centavos(r.valor_pago),
		data_lancamento: r.data_lancamento || null, vencimento: r.vencimento || null, data_pagamento: r.data_pagamento || null,
		pago: n(r.valor_pago) > 0 ? 'S' : 'N',
		descontado: t(r.descontado) === 'S' ? 'S' : 'N', cartorio: t(r.cartorio) === 'S' ? 'S' : 'N',
		caucao: t(r.caucao) === 'S' ? 'S' : 'N', perdido: t(r.perdido) === 'S' ? 'S' : 'N',
		...Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_'))),
	};
	linha.chave = agrupar === 'proprietario' ? `${linha.codigo}-${linha.proprietario}` : String(linha.codigo);
	if (agrupar === 'imovel') Object.assign(linha, { grupo: linha.imovel, grupo_nome: linha.imovel_nome || (linha.imovel ? `Imóvel ${linha.imovel}` : 'Sem imóvel') });
	if (agrupar === 'proprietario') Object.assign(linha, { grupo: linha.proprietario, grupo_nome: linha.proprietario_nome || 'Sem proprietário' });
	if (agrupar === 'locatario') Object.assign(linha, { grupo: linha.locatario, grupo_nome: linha.locatario_nome || 'Sem locatário' });
	return linha;
}

const ORDENACOES = {
	codigo: 'R.CODIGO',
	documento: 'R.DOCUMENTO',
	filial: 'R.FILIAL',
	parcela: 'R.PARCELA',
	locatario: 'C.NOME',
	proprietario: 'F.RAZAO_SOCIAL',
	imovel: 'B.NUMERO',
	valor: 'R.VALOR',
	juros: 'R.JUROS',
	multa: 'R.VALOR_MULTA',
	desconto: 'R.DESCONTO',
	valor_pago: 'R.VALOR_PAGO',
	data_lancamento: 'R.DATA_LANCAMENTO',
	vencimento: 'R.VENCIMENTO',
	data_pagamento: 'R.DATA_PGTO',
	ordem_repasse: 'X.ordem',
};

/** Ordem do relatório do desktop: o grupo (nome e código), a data escolhida e o documento. */
function ordemPadrao(o) {
	return [...AGRUPAMENTOS[o.agrupar].ordem, TIPOS_DATA[o.ordemData], 'R.DOCUMENTO', 'R.CODIGO'].join(', ');
}

/** ORDER BY pedida pela grid; sem ordem, a do relatório. */
function ordenacao(ordemPedida, o, extras = []) {
	const padrao = ordemPadrao(o);
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, ${padrao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Condição externa (sobre X, R, B, C, F): busca por texto e filtro avançado. */
function condicaoExterna(q = {}, { permitido = () => true } = {}) {
	const where = ['1 = 1'];
	const repl = {};
	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['R.DOCUMENTO LIKE :texto', 'R.NUM_BLOQUETO LIKE :texto', 'C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'C.CPF LIKE :texto',
			'F.RAZAO_SOCIAL LIKE :texto', 'F.NOME_FANTASIA LIKE :texto', 'B.NUMERO LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.unshift('R.CODIGO = :numero', 'X.locacao = :numero', 'X.ordem = :numero');
			repl.numero = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroRecebimento('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: where.join(' AND '), repl };
}

/**
 * Listagem com contagem, totais, colunas escolhidas, ordem e página. q: filtros do desktop (filial, imovel, locatario,
 * proprietario, tipo_data, data_inicio, data_fim, pagamento, situacao, tipo_loja, nao_repassados, agrupar, ordem_data) e
 * da grid (texto, ids, avancado, somente_total, colunas, ordem, offset, limit).
 */
async function listar(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const interna = consultaInterna(q, { acesso });
	const externa = condicaoExterna(q, { permitido });
	const from = filtros.FROM(interna.sql);
	const repl = { ...interna.repl, ...externa.repl };
	const [tot = {}] = await consultar(`SELECT COUNT(*) total, COUNT(DISTINCT R.CODIGO) titulos, SUM(R.VALOR) valor, SUM(R.JUROS) juros,
		SUM(R.VALOR_MULTA) multa, SUM(R.DESCONTO) desconto, SUM(R.VALOR_PAGO) valor_pago, SUM(R.VALOR_PAGO > 0) pagos
		FROM ${from} WHERE ${externa.sql}`, repl);
	const resposta = {
		total: n(tot.total),
		agrupar: interna.opcoes.agrupar,
		totais: {
			titulos: n(tot.titulos), pagos: n(tot.pagos), valor: centavos(tot.valor), juros: centavos(tot.juros), multa: centavos(tot.multa),
			desconto: centavos(tot.desconto), valor_pago: centavos(tot.valor_pago),
		},
	};
	if (q.somente_total === '1' || q.somente_total === 1) return resposta;
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((k) => catalogo[k].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()} ${colunasGrid.selectExtra(catalogo, extras)} FROM ${from}
		WHERE ${externa.sql} ORDER BY ${ordenacao(q.ordem, interna.opcoes, extras)} ${pagina}`, repl);
	return { ...resposta, data: linhas.map((l) => normalizar(l, interna.opcoes.agrupar)) };
}

/** Título pelo código, só se o usuário o vê; ErroRecebimento 'nao_encontrado' (404) se não. */
async function lerOuFalhar(codigo, acesso = {}) {
	const id = inteiro(codigo);
	const interna = consultaInterna({ ids: String(id || 0) }, { acesso, semPeriodo: true });
	const [r] = id ? await consultar(`SELECT ${CAMPOS()} FROM ${filtros.FROM(interna.sql)}`, interna.repl) : [];
	if (!r) throw new ErroRecebimento('nao_encontrado', 'Título não encontrado (pode ter sido excluído, não ser de aluguel ou ser de uma empresa não liberada para você).');
	return normalizar(r);
}

/**
 * Prévia do título: os dados da listagem, as ligações com o movimento da locação (proprietário, imóvel, lançamento,
 * situação do repasse e ordem) e os lançamentos de ordens de repasse gerados pelo título.
 */
async function resumo(codigo, acesso = {}) {
	const titulo = await lerOuFalhar(codigo, acesso);
	const [vinculos, repasses] = await Promise.all([
		consultar(`SELECT LR.ID_LIGACAO id, ${PROPRIETARIO} proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_razao, TRIM(F.NOME_FANTASIA) proprietario_fantasia,
				M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel, TRIM(B.NUMERO) imovel_nome, M.TIPO_LANCAMENTO tipo_lancamento, M.VALOR valor,
				M.COMPETENCIA competencia, M.EXERCICIO exercicio, M.REPASSAR repassar, LR.SITUACAO_REPASSE situacao_repasse,
				LR.LIG_ID_ORDEM_CONTRATO_ADM ordem, LR.BAIXA_PARCIAL baixa_parcial
			FROM locacao_ct_receb LR
			JOIN mvto_locacoes M ON M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA
			LEFT JOIN boxes B ON B.ID_BOX = M.LIG_ID_IMOVEL AND M.TIPO_IMOVEL = 'B'
			LEFT JOIN ${filtros.publico()}.cad_forn F ON F.CODIGO = ${PROPRIETARIO}
			WHERE LR.LIG_CODIGO_CT_RECEB = :codigo ORDER BY LR.ID_LIGACAO`, { codigo: titulo.codigo }),
		consultar(`SELECT MO.LIG_ID_ORDEM_ADM ordem, MO.DEFINITIVO definitivo, MO.LIG_ID_PROPRIETARIO proprietario, SUM(MO.VALOR) valor, COUNT(*) lancamentos
			FROM mvto_contrato_adm MO WHERE MO.LIG_CODIGO_CT_RECEB_GERADOR = :codigo
			GROUP BY MO.LIG_ID_ORDEM_ADM, MO.DEFINITIVO, MO.LIG_ID_PROPRIETARIO ORDER BY MO.LIG_ID_ORDEM_ADM`, { codigo: titulo.codigo }),
	]);
	return {
		...titulo,
		vinculos: vinculos.map((v) => ({
			id: n(v.id), proprietario: n(v.proprietario),
			proprietario_nome: nomeValido(v.proprietario_razao) || nomeValido(v.proprietario_fantasia) || (n(v.proprietario) ? `Fornecedor ${n(v.proprietario)}` : ''),
			locacao: n(v.locacao), imovel: n(v.imovel), imovel_nome: t(v.imovel_nome),
			tipo_lancamento: t(v.tipo_lancamento), tipo_lancamento_texto: TIPOS_LANCAMENTO[t(v.tipo_lancamento)] || t(v.tipo_lancamento),
			valor: centavos(v.valor), competencia: n(v.competencia), exercicio: n(v.exercicio), repassar: t(v.repassar) === 'S' ? 'S' : 'N',
			situacao_repasse: t(v.situacao_repasse) || 'A', situacao_repasse_texto: SITUACOES_REPASSE[t(v.situacao_repasse) || 'A'] || t(v.situacao_repasse),
			ordem: n(v.ordem), baixa_parcial: t(v.baixa_parcial) === 'S' ? 'S' : 'N',
		})),
		repasses: repasses.map((r) => ({
			ordem: n(r.ordem), definitivo: t(r.definitivo) === 'S' ? 'S' : 'N', proprietario: n(r.proprietario), valor: centavos(r.valor), lancamentos: n(r.lancamentos),
		})),
	};
}

/** Texto dos filtros do desktop (cabeçalho do relatório e da exportação). */
function descreverFiltros(q = {}, nomes = {}) {
	const o = opcoes(q);
	const partes = [];
	const br = (d) => (dataValida(d) ? d.split('-').reverse().join('/') : '');
	partes.push(inteiro(q.filial) ? `Empresa: ${nomes.empresa || inteiro(q.filial)}` : 'Empresa: todas as liberadas');
	if (dataValida(q.data_inicio) && dataValida(q.data_fim)) partes.push(`${ROTULOS_DATA[o.tipoData]}: ${br(q.data_inicio)} a ${br(q.data_fim)}`);
	if (inteiro(q.imovel)) partes.push(`Imóvel: ${nomes.imovel || inteiro(q.imovel)}`);
	if (inteiro(q.locatario)) partes.push(`Locatário: ${nomes.locatario || inteiro(q.locatario)}`);
	if (inteiro(q.proprietario)) partes.push(`Proprietário: ${nomes.proprietario || inteiro(q.proprietario)}`);
	if (o.pagamento !== 'todos') partes.push(o.pagamento === 'pagos' ? 'Pagos' : 'Pendentes');
	if (o.situacao !== 'todos') partes.push(ROTULOS_SITUACAO[o.situacao]);
	if (o.tipoLoja !== 'todos') partes.push(o.tipoLoja === 'propria' ? 'Lojas próprias' : 'Lojas administradas');
	if (o.naoRepassados) partes.push('Não repassados');
	if (o.agrupar !== 'nenhum') partes.push(`Agrupado por ${AGRUPAMENTOS[o.agrupar].rotulo.toLowerCase()}`);
	partes.push(`Ordem: ${ROTULOS_DATA[o.ordemData].toLowerCase()}`);
	return partes.join(' · ');
}

module.exports = {
	listar, resumo, lerOuFalhar, descreverFiltros, opcoes, periodo, consultaInterna,
	ErroRecebimento, TIPOS_DATA, AGRUPAMENTOS, ROTULOS_DATA, TIPOS_LANCAMENTO, SITUACOES_REPASSE,
};
