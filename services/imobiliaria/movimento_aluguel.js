const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/movimento_aluguel_filtros');

/*
 * Imobiliária > Relatórios gerenciais > Movimento de aluguel por período (SAX desktop: IMOBILIARIA/forms_relatorio/
 * u_relMovimentoAluguel.pas e o ScriptText de RELATORIO/arquivos_de_relatorio/relatorioMovimentoAluguel.fr3 — versão do
 * develop corrigida no commit 17a9ad8dc). Só regras, sem HTTP.
 *
 * O movimento das ordens de faturamento de aluguel (mvto_locacoes "M" de ordens_locacao_parcelas "O", da locação "A" da
 * mesma empresa da ordem). Listagem e relatório: uma linha por empresa × proprietário × ordem × locação × imóvel (a
 * qryPrimeiro), das ordens com o VENCIMENTO INICIAL no período (obrigatório). Totais da linha, como o DetailData1:
 *   - parcela (Locação) = valor das parcelas (P); bruto = aluguel das parcelas; desconto = desconto das parcelas;
 *   - I.R. = valor dos lançamentos de I.R. (IR); taxa = valor da taxa de administração (X);
 *   - outros = valor dos demais lançamentos (extras, faturamento de loja, 13º...).
 * No desktop a consulta dos lançamentos tirava a taxa (X), e a "Taxa" dos totais saía sempre zerada; aqui ela soma os
 * lançamentos de taxa, que é o que a opção "Exibir taxa" pretende mostrar.
 * Filtro de serviço: vale para as linhas e para os valores (só os lançamentos do serviço).
 *
 * Planilha anual (GerarExcel corrigido): uma linha por empresa × proprietário × locação × imóvel, das ordens com o
 * vencimento inicial e o final no período (de um só ano); os meses pelo vencimento final da ordem, com as parcelas do mesmo
 * mês somadas: aluguel, desconto e líquido das parcelas (P) e outros = demais lançamentos (menos a taxa), crédito somando
 * e débito subtraindo.
 *
 * Empresas liberadas ao usuário (Colaboradores > Liberação de filial): só as ordens dessas empresas.
 */

class ErroMovimento extends Error {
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
const nomeValido = (v) => (/[\p{L}\p{N}]/u.test(t(v)) ? t(v) : '');
const dataSql = filtros.dataSql;
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

const PROPRIETARIO = 'COALESCE(M.LIG_ID_PROPRIETARIO, 0)';
const VALOR = 'COALESCE(M.VALOR, 0)';
const TIPOS_LANCAMENTO = {
	P: 'Parcela', F: 'Faturamento de loja', FT: 'Faturamento de loja', E: 'Extra', EX: 'Extra', D: '13º', IR: 'Imposto de renda',
	X: 'Taxa adm.', R: 'Res sperata', O: 'Outro',
};

/** Chave da linha: ordem-locação-imóvel-proprietário. */
const chaveDe = (r) => `${n(r.ordem)}-${n(r.locacao)}-${n(r.imovel)}-${n(r.proprietario)}`;
function lerChave(chave) {
	const partes = String(chave || '').split('-').map((x) => parseInt(x, 10));
	if (partes.length !== 4 || partes.some((x) => !Number.isFinite(x) || x < 0) || !partes[0]) return null;
	const [ordem, locacao, imovel, proprietario] = partes;
	return { ordem, locacao, imovel, proprietario };
}

/** Período obrigatório e em ordem, como o desktop (ValidarPeriodo). `mesmoAno`: a planilha anual. */
function periodo(q = {}, { mesmoAno = false } = {}) {
	const inicio = String(q.data_inicio || '').slice(0, 10);
	const fim = String(q.data_fim || '').slice(0, 10);
	if (!dataValida(inicio) || !dataValida(fim)) throw new ErroMovimento('invalido', 'Informe a data inicial e a data final.', { erros: ['periodo'] });
	if (fim < inicio) throw new ErroMovimento('invalido', 'A data final deve ser igual ou posterior à data inicial.', { erros: ['periodo'] });
	if (mesmoAno && inicio.slice(0, 4) !== fim.slice(0, 4)) {
		throw new ErroMovimento('invalido', 'A planilha mostra os meses de um ano: escolha um período dentro do mesmo ano.', { erros: ['periodo'] });
	}
	return { inicio, fim };
}

/** Condições do desktop sobre o movimento (M, O, A): empresa, liberadas, proprietário, locatário, imóvel, serviço. */
function condicoesBase(q = {}, acesso = {}) {
	const where = ['M.ID_CONTROLE <> 0', 'A.LIG_ID_FILIAL = O.LIG_ID_FILIAL'];
	const repl = {};
	if (Array.isArray(acesso.filiais)) where.push(acesso.filiais.length ? `O.LIG_ID_FILIAL IN (${acesso.filiais.map(n).join(',')})` : '1 = 0');
	if (inteiro(q.filial)) { where.push('O.LIG_ID_FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (inteiro(q.proprietario)) { where.push('M.LIG_ID_PROPRIETARIO = :proprietario'); repl.proprietario = inteiro(q.proprietario); }
	if (inteiro(q.locatario)) { where.push('A.LIG_ID_LOCATARIO = :locatario'); repl.locatario = inteiro(q.locatario); }
	if (inteiro(q.imovel)) { where.push('M.LIG_ID_IMOVEL = :imovel'); repl.imovel = inteiro(q.imovel); }
	if (inteiro(q.servico)) { where.push('M.LIG_ID_SERVICO = :servico'); repl.servico = inteiro(q.servico); }
	return { where, repl };
}

const FROM_MOVIMENTO = `mvto_locacoes M
		JOIN ordens_locacao_parcelas O ON O.ID_ORDEM = M.LIG_ID_ORDEM
		JOIN locacoes A ON A.ID_LOCACAO = M.LIG_ID_LOCACAO`;

/**
 * Consulta interna (apelido X na listagem): o movimento agrupado por empresa, proprietário, ordem, locação e imóvel, com
 * os totais da linha. `chave`: uma linha só (prévia), sem exigir o período.
 */
function consultaInterna(q = {}, { acesso = {}, chave = null } = {}) {
	const { where, repl } = condicoesBase(q, acesso);
	if (chave) {
		where.push('M.LIG_ID_ORDEM = :cOrdem', 'M.LIG_ID_LOCACAO = :cLocacao', 'M.LIG_ID_IMOVEL = :cImovel', `${PROPRIETARIO} = :cProprietario`);
		Object.assign(repl, { cOrdem: chave.ordem, cLocacao: chave.locacao, cImovel: chave.imovel, cProprietario: chave.proprietario });
	} else {
		const p = periodo(q);
		where.push('O.VENCIMENTO_INICIAL BETWEEN :inicio AND :fim');
		Object.assign(repl, p);
	}
	const sql = `SELECT O.LIG_ID_FILIAL filial, ${PROPRIETARIO} proprietario, M.LIG_ID_ORDEM ordem, M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel,
			MAX(M.TIPO_IMOVEL) tipo_imovel, MAX(M.IMOVEIS_AGRUPADOS) imoveis_agrupados, MAX(A.LIG_ID_LOCATARIO) locatario,
			SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR_ALUGUEL, 0), 0)) bruto,
			SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR_DESCONTO, 0), 0)) desconto,
			SUM(IF(M.TIPO_LANCAMENTO = 'P', ${VALOR}, 0)) parcela,
			SUM(IF(M.TIPO_LANCAMENTO = 'IR', ${VALOR}, 0)) ir,
			SUM(IF(M.TIPO_LANCAMENTO = 'X', ${VALOR}, 0)) taxa,
			SUM(IF(M.TIPO_LANCAMENTO NOT IN ('P', 'IR', 'X'), ${VALOR}, 0)) outros,
			SUM(M.DECIMO = 'S') decimo, SUM(M.TIPO_LANCAMENTO <> 'X') lancamentos
		FROM ${FROM_MOVIMENTO}
		WHERE ${where.join(' AND ')}
		GROUP BY O.LIG_ID_FILIAL, ${PROPRIETARIO}, M.LIG_ID_ORDEM, M.LIG_ID_LOCACAO, M.LIG_ID_IMOVEL`;
	return { sql, repl };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Listagem
 * ------------------------------------------------------------------------------------------------------------- */

const CAMPOS = () => `X.filial filial, ${filtros.SQL.empresa()} empresa_nome, X.proprietario proprietario, X.ordem ordem, X.locacao locacao,
	X.imovel imovel, X.tipo_imovel tipo_imovel, X.imoveis_agrupados imoveis_agrupados, X.locatario locatario,
	TRIM(O.DESCRICAO) ordem_descricao, ${dataSql('O.VENCIMENTO_INICIAL')} vencimento_inicial, ${dataSql('O.VENCIMENTO_FINAL')} vencimento_final,
	COALESCE(O.SITUACAO, 'A') situacao_ordem, TRIM(IF(X.tipo_imovel = 'S', S.IDENTIFICACAO, B.NUMERO)) imovel_nome,
	TRIM(C.NOME) locatario_razao, TRIM(C.APELIDO) locatario_apelido, TRIM(C.CPF) locatario_documento,
	TRIM(F.RAZAO_SOCIAL) proprietario_razao, TRIM(F.NOME_FANTASIA) proprietario_fantasia, TRIM(F.CNPJ) proprietario_documento,
	X.bruto bruto, X.desconto desconto, X.parcela parcela, X.ir ir, X.taxa taxa, X.outros outros, X.decimo decimo, X.lancamentos lancamentos`;

function normalizar(r) {
	const filial = n(r.filial);
	const linha = {
		filial, empresa_nome: filial ? t(r.empresa_nome) || `Empresa ${filial}` : '',
		ordem: n(r.ordem), ordem_descricao: t(r.ordem_descricao), vencimento_inicial: r.vencimento_inicial || null, vencimento_final: r.vencimento_final || null,
		situacao_ordem: t(r.situacao_ordem) || 'A', situacao_ordem_texto: filtros.SITUACOES_ORDEM[t(r.situacao_ordem) || 'A'] || t(r.situacao_ordem),
		locacao: n(r.locacao), imovel: n(r.imovel), tipo_imovel: t(r.tipo_imovel) || 'B',
		imovel_nome: t(r.imovel_nome) || t(r.imoveis_agrupados) || (n(r.imovel) ? `Imóvel ${n(r.imovel)}` : ''), imoveis_agrupados: t(r.imoveis_agrupados),
		locatario: n(r.locatario),
		locatario_nome: nomeValido(r.locatario_razao) || nomeValido(r.locatario_apelido) || (n(r.locatario) ? `Cliente ${n(r.locatario)}` : ''),
		locatario_apelido: nomeValido(r.locatario_apelido), locatario_documento: t(r.locatario_documento),
		proprietario: n(r.proprietario),
		proprietario_nome: nomeValido(r.proprietario_razao) || nomeValido(r.proprietario_fantasia) || (n(r.proprietario) ? `Fornecedor ${n(r.proprietario)}` : 'Sem proprietário'),
		proprietario_fantasia: nomeValido(r.proprietario_fantasia), proprietario_documento: t(r.proprietario_documento),
		bruto: centavos(r.bruto), desconto: centavos(r.desconto), parcela: centavos(r.parcela), ir: centavos(r.ir), taxa: centavos(r.taxa),
		outros: centavos(r.outros), decimo: n(r.decimo), lancamentos: n(r.lancamentos),
		...Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_'))),
	};
	linha.chave = chaveDe(linha);
	linha.id = linha.chave;
	return linha;
}

const ORDENACOES = {
	ordem: 'X.ordem',
	filial: 'X.filial',
	imovel: 'imovel_nome',
	locatario: 'C.NOME',
	proprietario: 'F.RAZAO_SOCIAL',
	bruto: 'X.bruto',
	desconto: 'X.desconto',
	parcela: 'X.parcela',
	ir: 'X.ir',
	outros: 'X.outros',
	taxa: 'X.taxa',
	lancamentos: 'X.lancamentos',
	vencimento_inicial: 'O.VENCIMENTO_INICIAL',
	vencimento_final: 'O.VENCIMENTO_FINAL',
};

// Ordem do relatório do desktop: empresa, proprietário (nome e código), imóveis, ordem, locação e imóvel
const ORDEM_PADRAO = 'X.filial, F.RAZAO_SOCIAL, X.proprietario, X.imoveis_agrupados, X.ordem, X.locacao, X.imovel';

function ordenacao(ordemPedida, extras = []) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, ${ORDEM_PADRAO}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, ${ORDEM_PADRAO}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return ORDEM_PADRAO;
}

/** Condição externa (sobre X, O, B, S, C, F): busca por texto, selecionados e filtro avançado. */
function condicaoExterna(q = {}, { permitido = () => true } = {}) {
	const where = ['1 = 1'];
	const repl = {};
	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['O.DESCRICAO LIKE :texto', 'C.NOME LIKE :texto', 'C.APELIDO LIKE :texto', 'C.CPF LIKE :texto', 'F.RAZAO_SOCIAL LIKE :texto',
			'F.NOME_FANTASIA LIKE :texto', 'F.CNPJ LIKE :texto', 'B.NUMERO LIKE :texto', 'S.IDENTIFICACAO LIKE :texto', 'X.imoveis_agrupados LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.unshift('X.ordem = :numero', 'X.locacao = :numero');
			repl.numero = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.ids !== undefined && q.ids !== '') {
		const chaves = String(q.ids).split(',').map(lerChave).filter(Boolean).slice(0, 2000);
		where.push(chaves.length
			? `(${chaves.map((c) => `(X.ordem = ${c.ordem} AND X.locacao = ${c.locacao} AND X.imovel = ${c.imovel} AND X.proprietario = ${c.proprietario})`).join(' OR ')})`
			: '1 = 0');
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroMovimento('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: where.join(' AND '), repl };
}

/**
 * Listagem com contagem, totais, colunas escolhidas, ordem e página. q: filtros do desktop (filial, proprietario,
 * locatario, imovel, servico, data_inicio, data_fim) e da grid (texto, ids, avancado, somente_total, colunas, ordem,
 * offset, limit).
 */
async function listar(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const interna = consultaInterna(q, { acesso });
	const externa = condicaoExterna(q, { permitido });
	const from = filtros.FROM(interna.sql);
	const repl = { ...interna.repl, ...externa.repl };
	const [tot = {}] = await consultar(`SELECT COUNT(*) total, COUNT(DISTINCT X.ordem) ordens, COUNT(DISTINCT X.proprietario) proprietarios,
		SUM(X.bruto) bruto, SUM(X.desconto) desconto, SUM(X.parcela) parcela, SUM(X.ir) ir, SUM(X.taxa) taxa, SUM(X.outros) outros
		FROM ${from} WHERE ${externa.sql}`, repl);
	const resposta = {
		total: n(tot.total),
		totais: {
			ordens: n(tot.ordens), proprietarios: n(tot.proprietarios), bruto: centavos(tot.bruto), desconto: centavos(tot.desconto),
			parcela: centavos(tot.parcela), ir: centavos(tot.ir), taxa: centavos(tot.taxa), outros: centavos(tot.outros),
		},
	};
	if (q.somente_total === '1' || q.somente_total === 1) return resposta;
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((k) => catalogo[k].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()} ${colunasGrid.selectExtra(catalogo, extras)} FROM ${from}
		WHERE ${externa.sql} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { ...resposta, data: linhas.map(normalizar) };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Lançamentos e títulos gerados (prévia e relatório)
 * ------------------------------------------------------------------------------------------------------------- */

const normalizarLancamento = (l) => ({
	id: n(l.id), ordem: n(l.ordem), locacao: n(l.locacao), imovel: n(l.imovel), proprietario: n(l.proprietario),
	servico: n(l.servico), servico_nome: t(l.servico_nome), decimo: t(l.decimo) === 'S' ? 'S' : 'N',
	tipo: t(l.tipo), tipo_texto: TIPOS_LANCAMENTO[t(l.tipo)] || t(l.tipo), deb_cre: t(l.deb_cre),
	parcela: n(l.parcela), competencia: n(l.competencia), exercicio: n(l.exercicio), vencimento: l.vencimento || null,
	valor: centavos(l.valor), valor_aluguel: centavos(l.valor_aluguel), valor_desconto: centavos(l.valor_desconto), observacao: t(l.observacao),
	// "Valor" do relatório: na parcela, o aluguel menos o desconto; nos demais, o valor gerado no faturamento
	valor_liquido: t(l.tipo) === 'P' ? centavos(n(l.valor_aluguel) - n(l.valor_desconto)) : centavos(l.valor),
});

/** Lançamentos das ordens (a consulta Mvto do relatório: ordem, proprietário, locação, imóvel e, se houver, serviço). */
async function lancamentosDas(ordens, { servico = 0, comTaxa = true } = {}) {
	if (!ordens.length) return [];
	const linhas = await consultar(`SELECT M.ID_CONTROLE id, M.LIG_ID_ORDEM ordem, M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel,
			${PROPRIETARIO} proprietario, M.LIG_ID_SERVICO servico, TRIM(D.APLICACAO) servico_nome, M.DECIMO decimo, M.TIPO_LANCAMENTO tipo,
			M.DEB_CRE deb_cre, M.PARCELA parcela, M.COMPETENCIA competencia, M.EXERCICIO exercicio, ${dataSql('M.VENCIMENTO')} vencimento,
			M.VALOR valor, M.VALOR_ALUGUEL valor_aluguel, M.VALOR_DESCONTO valor_desconto, M.OBSERVACAO observacao
		FROM mvto_locacoes M
		LEFT JOIN ${filtros.publico()}.cad_serv D ON D.CODIGO = M.LIG_ID_SERVICO
		WHERE M.LIG_ID_ORDEM IN (${[...new Set(ordens.map(n))].join(',')})${servico ? ' AND M.LIG_ID_SERVICO = :servico' : ''}${comTaxa ? '' : " AND M.TIPO_LANCAMENTO <> 'X'"}
		ORDER BY M.LIG_ID_ORDEM, M.LIG_ID_SERVICO, M.PARCELA, M.ID_CONTROLE`, { servico });
	return linhas.map(normalizarLancamento);
}

/** Títulos a receber gerados pelas ordens (a consulta ctReceb: sem I.R. e taxa, sem baixa parcial, sem repetir o título). */
async function titulosDas(ordens, acesso = {}) {
	if (!ordens.length) return [];
	const cf = Array.isArray(acesso.filiais) ? (acesso.filiais.length ? ` AND R.FILIAL IN (${acesso.filiais.map(n).join(',')})` : ' AND 1 = 0') : '';
	const linhas = await consultar(`SELECT a.LIG_ID_ORDEM ordem, a.LIG_ID_LOCACAO locacao, a.LIG_ID_IMOVEL imovel, COALESCE(a.LIG_ID_PROPRIETARIO, 0) proprietario,
			R.CODIGO codigo, R.FILIAL filial, TRIM(R.DOCUMENTO) documento, R.VALOR valor, R.VALOR_PAGO valor_pago,
			${dataSql('R.VENCIMENTO')} vencimento, ${dataSql('R.DATA_PGTO')} data_pagamento
		FROM mvto_locacoes a
		JOIN locacao_ct_receb b ON b.LIG_ID_ORDEM_LOCACAO = a.LIG_ID_ORDEM AND b.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND b.LIG_ID_MVTO_LOCA = a.ID_CONTROLE
		JOIN ${filtros.financeiro()}.ct_receb R ON R.CODIGO = b.LIG_CODIGO_CT_RECEB
		WHERE a.TIPO_LANCAMENTO NOT IN ('X', 'IR') AND a.LIG_ID_ORDEM IN (${[...new Set(ordens.map(n))].join(',')})
			AND b.LIG_CODIGO_CT_RECEB <> 0 AND b.BAIXA_PARCIAL = 'N'${cf}
		GROUP BY a.LIG_ID_ORDEM, a.LIG_ID_LOCACAO, a.LIG_ID_IMOVEL, COALESCE(a.LIG_ID_PROPRIETARIO, 0), R.CODIGO
		ORDER BY R.VENCIMENTO, R.DOCUMENTO`);
	return linhas.map((r) => ({
		ordem: n(r.ordem), locacao: n(r.locacao), imovel: n(r.imovel), proprietario: n(r.proprietario), codigo: n(r.codigo), filial: n(r.filial),
		documento: t(r.documento), valor: centavos(r.valor), valor_pago: centavos(r.valor_pago), vencimento: r.vencimento || null,
		data_pagamento: r.data_pagamento || null, pago: n(r.valor_pago) > 0 ? 'S' : 'N',
	}));
}

const daLinha = (linha) => (x) => x.ordem === linha.ordem && x.locacao === linha.locacao && x.imovel === linha.imovel && x.proprietario === linha.proprietario;

/** Prévia: a linha com os lançamentos (inclusive a taxa) e os títulos gerados. 404 fora das empresas liberadas. */
async function resumo(chaveTexto, acesso = {}) {
	const chave = lerChave(chaveTexto);
	if (!chave) throw new ErroMovimento('nao_encontrado', 'Linha do movimento não encontrada.');
	const interna = consultaInterna({}, { acesso, chave });
	const [r] = await consultar(`SELECT ${CAMPOS()} FROM ${filtros.FROM(interna.sql)}`, interna.repl);
	if (!r) throw new ErroMovimento('nao_encontrado', 'Movimento não encontrado (a ordem pode ter sido excluída ou ser de uma empresa não liberada para você).');
	const linha = normalizar(r);
	const [lancamentos, titulos] = await Promise.all([lancamentosDas([linha.ordem]), titulosDas([linha.ordem], acesso)]);
	return { ...linha, lancamentos: lancamentos.filter(daLinha(linha)), titulos: titulos.filter(daLinha(linha)) };
}

/**
 * Relatório (PDF do desktop): as linhas da listagem na ordem do relatório, cada uma com os lançamentos (sem a taxa, como o
 * desktop; só o serviço do filtro) e os documentos gerados.
 */
async function relatorio(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const lista = await listar({ ...q, ordem: '', colunas: '', offset: 0, limit: -1 }, { permitido, acesso });
	const ordens = lista.data.map((l) => l.ordem);
	const [lancamentos, titulos] = await Promise.all([lancamentosDas(ordens, { servico: inteiro(q.servico), comTaxa: false }), titulosDas(ordens, acesso)]);
	const porChave = (itens) => itens.reduce((m, x) => { const k = chaveDe(x); (m[k] = m[k] || []).push(x); return m; }, {});
	const lPorChave = porChave(lancamentos);
	const tPorChave = porChave(titulos);
	return {
		total: lista.total, totais: lista.totais,
		data: lista.data.map((l) => ({ ...l, lancamentos: lPorChave[l.chave] || [], documentos: (tPorChave[l.chave] || []).map((x) => x.documento) })),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Planilha anual
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * Planilha anual (GerarExcel): uma linha por empresa × proprietário × locação × imóvel, com os 12 meses do ano (pelo
 * vencimento final da ordem): aluguel, desconto, outros e líquido.
 */
async function planilhaAnual(q = {}, { acesso = {} } = {}) {
	const p = periodo(q, { mesmoAno: true });
	const { where, repl } = condicoesBase(q, acesso);
	where.push('O.VENCIMENTO_INICIAL BETWEEN :inicio AND :fim', 'O.VENCIMENTO_FINAL BETWEEN :inicio AND :fim');
	Object.assign(repl, p);
	const linhas = await consultar(`SELECT X.*, TRIM(C.NOME) locatario_razao, TRIM(C.APELIDO) locatario_apelido, TRIM(F.RAZAO_SOCIAL) proprietario_razao
		FROM (SELECT O.LIG_ID_FILIAL filial, ${PROPRIETARIO} proprietario, M.LIG_ID_LOCACAO locacao, M.LIG_ID_IMOVEL imovel,
				MAX(M.IMOVEIS_AGRUPADOS) imoveis_agrupados, MAX(A.LIG_ID_LOCATARIO) locatario, MONTH(O.VENCIMENTO_FINAL) mes,
				SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR_ALUGUEL, 0), 0)) aluguel,
				SUM(IF(M.TIPO_LANCAMENTO = 'P', COALESCE(M.VALOR_DESCONTO, 0), 0)) desconto,
				SUM(IF(M.TIPO_LANCAMENTO NOT IN ('P', 'X'), IF(M.DEB_CRE = 'C', ${VALOR}, IF(M.DEB_CRE = 'D', -${VALOR}, 0)), 0)) outros,
				SUM(IF(M.TIPO_LANCAMENTO = 'P', ${VALOR}, 0)) liquido
			FROM ${FROM_MOVIMENTO}
			WHERE ${where.join(' AND ')}
			GROUP BY O.LIG_ID_FILIAL, ${PROPRIETARIO}, M.LIG_ID_LOCACAO, M.LIG_ID_IMOVEL, MONTH(O.VENCIMENTO_FINAL)) X
		LEFT JOIN ${filtros.publico()}.cad_clie C ON C.CODIGO = X.locatario
		LEFT JOIN ${filtros.publico()}.cad_forn F ON F.CODIGO = X.proprietario AND X.proprietario > 0`, repl);
	const mapa = new Map();
	for (const l of linhas) {
		const chave = `${n(l.filial)}-${n(l.proprietario)}-${n(l.locacao)}-${n(l.imovel)}`;
		if (!mapa.has(chave)) {
			mapa.set(chave, {
				filial: n(l.filial), proprietario: n(l.proprietario), locacao: n(l.locacao), imovel: n(l.imovel), imoveis_agrupados: t(l.imoveis_agrupados),
				locatario: n(l.locatario), locatario_nome: nomeValido(l.locatario_razao) || nomeValido(l.locatario_apelido), locatario_fantasia: nomeValido(l.locatario_apelido),
				proprietario_nome: nomeValido(l.proprietario_razao) || (n(l.proprietario) ? `Fornecedor ${n(l.proprietario)}` : ''),
				meses: Array.from({ length: 12 }, () => ({ aluguel: 0, desconto: 0, outros: 0, liquido: 0 })),
			});
		}
		const item = mapa.get(chave);
		if (!item.imoveis_agrupados && t(l.imoveis_agrupados)) item.imoveis_agrupados = t(l.imoveis_agrupados);
		const m = item.meses[n(l.mes) - 1];
		if (m) ['aluguel', 'desconto', 'outros', 'liquido'].forEach((c) => { m[c] = centavos(m[c] + n(l[c])); });
	}
	// Ordem do desktop: imóveis agrupados, locação e proprietário
	const data = [...mapa.values()].sort((a, b) => a.imoveis_agrupados.localeCompare(b.imoveis_agrupados, 'pt-BR')
		|| a.locacao - b.locacao || a.proprietario - b.proprietario || a.imovel - b.imovel || a.filial - b.filial);
	return { ano: Number(p.inicio.slice(0, 4)), data_inicio: p.inicio, data_fim: p.fim, total: data.length, data };
}

module.exports = {
	listar, resumo, relatorio, planilhaAnual, periodo, consultaInterna, lerChave, chaveDe,
	ErroMovimento, TIPOS_LANCAMENTO,
};
