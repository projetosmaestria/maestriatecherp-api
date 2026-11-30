const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/imposto_renda_filtros');
const geracao = require('./imposto_renda_geracao');

/*
 * Imobiliária > Imposto de renda > Consulta imposto de renda (SAX desktop: IMOBILIARIA/forms_consulta/u_consultaOrdensIrpf.pas
 * e forms_cadastro/u_cadastroOrdensIrpf.pas): ordens IRPF e o movimento do ano, sem HTTP. A geração do movimento fica em
 * imposto_renda_geracao.js.
 *
 * Uma ordem (principal.ordens_irpf) é uma empresa + ano-calendário (EXERCICIO) + exercício da declaração (EXERCICIO_IR =
 * ano + 1), única por empresa e ano (como o desktop: "Exercício e Ano calendário já cadastrados para esta Filial"). O
 * movimento do ano é o de mvto_irpf_dimob (uma linha por proprietário/locação/imóvel/mês) e mvto_irpf_cnpj (um par
 * proprietário × locatário por locação), da empresa e do ano da ordem — não há ligação pelo número da ordem.
 *
 * Empresas liberadas ao usuário (Colaboradores > Liberação de filial): ordem de empresa não liberada não aparece (404).
 */

class ErroImpostoRenda extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' | 'duplicado' | 'bloqueado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const consultar = (sql, replacements = {}, opcoes = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
const executar = (sql, replacements = {}, opcoes = {}) => principal.query(sql, { replacements, ...opcoes });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) && x > 0 ? x : 0; };
const listaIds = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(inteiro).filter((x) => x > 0))];
const nomeValido = (v) => (/[\p{L}\p{N}]/u.test(t(v)) ? t(v) : '');
const dataSql = filtros.dataSql;
const XLOG = () => `\`${bancoEmpresa.prefixo()}_xlog\``;
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const anoAtual = () => new Date().getFullYear();

/** Condição de empresa (acesso.filiais: null = todas, [] = nenhuma). */
function condicaoFilial(acesso = {}, coluna = 'O.LIG_ID_FILIAL') {
	const lista = acesso.filiais;
	if (!Array.isArray(lista)) return '';
	return lista.length ? ` AND ${coluna} IN (${lista.map(n).join(',')})` : ' AND 1 = 0';
}
const liberada = (acesso, filial) => !Array.isArray(acesso.filiais) || acesso.filiais.includes(n(filial));

/* ---------------------------------------------------------------------------------------------------------------
 * Listagem
 * ------------------------------------------------------------------------------------------------------------- */

const CAMPOS = () => `O.ID_ORDEM id, O.LIG_ID_FILIAL filial, ${filtros.SQL.empresa()} empresa_nome, TRIM(E.RAZAO_SOCIAL) empresa_razao,
	TRIM(E.CNPJ) empresa_cnpj, O.EXERCICIO ano, O.EXERCICIO_IR exercicio_ir, COALESCE(O.DEFINITIVO, 'N') definitivo,
	${dataSql('O.DATA_CADASTRO')} data_cadastro, ${dataSql('O.DATA_ALTERACAO')} data_alteracao,
	${filtros.SQL.qtdLinhas()} qtd_linhas, ${filtros.SQL.qtdProprietarios()} qtd_proprietarios, ${filtros.SQL.qtdLocacoes()} qtd_locacoes,
	${filtros.SQL.aluguelDimob()} total_aluguel_dimob, ${filtros.SQL.taxaDimob()} total_taxa_dimob, ${filtros.SQL.irDimob()} total_ir_dimob,
	${filtros.SQL.baseInforme()} total_base_informe, ${filtros.SQL.taxaInforme()} total_taxa_informe, ${filtros.SQL.irInforme()} total_ir_informe,
	${filtros.SQL.empresaAssume()} qtd_empresa_assume, ${dataSql(filtros.SQL.ultimaGeracao())} ultima_geracao, ${filtros.SQL.anoAntigo()} ano_antigo`;

function normalizar(r) {
	const filial = n(r.filial);
	return {
		id: n(r.id),
		filial,
		empresa_nome: t(r.empresa_nome) || `Empresa ${filial}`,
		empresa_razao: t(r.empresa_razao),
		empresa_cnpj: t(r.empresa_cnpj),
		ano: n(r.ano),
		exercicio_ir: n(r.exercicio_ir),
		definitivo: t(r.definitivo).toUpperCase() === 'S' ? 'S' : 'N',
		data_cadastro: r.data_cadastro || '',
		data_alteracao: r.data_alteracao || '',
		qtd_linhas: n(r.qtd_linhas),
		qtd_proprietarios: n(r.qtd_proprietarios),
		qtd_locacoes: n(r.qtd_locacoes),
		total_aluguel_dimob: centavos(r.total_aluguel_dimob),
		total_taxa_dimob: centavos(r.total_taxa_dimob),
		total_ir_dimob: centavos(r.total_ir_dimob),
		total_base_informe: centavos(r.total_base_informe),
		total_taxa_informe: centavos(r.total_taxa_informe),
		total_ir_informe: centavos(r.total_ir_informe),
		qtd_empresa_assume: n(r.qtd_empresa_assume),
		ultima_geracao: r.ultima_geracao || '',
		ano_antigo: r.ano_antigo === 'S' ? 'S' : 'N',
		...Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_'))),
	};
}

const ORDENACOES = {
	id: 'O.ID_ORDEM',
	filial: 'O.LIG_ID_FILIAL',
	ano: 'O.EXERCICIO',
	exercicio_ir: 'O.EXERCICIO_IR',
	data_cadastro: 'O.DATA_CADASTRO',
	data_alteracao: 'O.DATA_ALTERACAO',
	qtd_linhas: 'qtd_linhas',
	qtd_proprietarios: 'qtd_proprietarios',
	qtd_locacoes: 'qtd_locacoes',
	total_aluguel_dimob: 'total_aluguel_dimob',
	total_base_informe: 'total_base_informe',
	total_ir_informe: 'total_ir_informe',
	ultima_geracao: 'ultima_geracao',
};

/** ORDER BY pedida (JSON [{ campo, ordem }]); sem ordem, a do desktop: ano mais recente primeiro, depois a empresa. */
function ordenacao(ordemPedida, extras = []) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, O.EXERCICIO DESC, O.LIG_ID_FILIAL`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, O.EXERCICIO DESC, O.LIG_ID_FILIAL`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'O.EXERCICIO DESC, O.LIG_ID_FILIAL';
}

/** Condição da listagem. q: { texto, filial, ano, ids, avancado }. */
function condicao(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const where = ['O.ID_ORDEM > 0'];
	const repl = {};
	const cf = condicaoFilial(acesso);
	if (cf) where.push(cf.replace(/^\s*AND\s+/i, ''));
	if (inteiro(q.filial)) { where.push('O.LIG_ID_FILIAL = :filial'); repl.filial = inteiro(q.filial); }
	if (inteiro(q.ano)) { where.push('O.EXERCICIO = :ano'); repl.ano = inteiro(q.ano); }
	if (q.ids !== undefined && q.ids !== '') {
		const ids = listaIds(q.ids);
		where.push(ids.length ? `O.ID_ORDEM IN (${ids.join(',')})` : '1 = 0');
	}
	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['E.RAZAO_SOCIAL LIKE :texto', 'E.NOME_FANTASIA LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.unshift('O.ID_ORDEM = :numero', 'O.EXERCICIO = :numero', 'O.EXERCICIO_IR = :numero');
			repl.numero = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroImpostoRenda('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { sql: where.join(' AND '), repl };
}

/** Listagem com contagem, totais, colunas escolhidas, ordem e página. */
async function listar(q = {}, { permitido = () => true, acesso = {} } = {}) {
	const c = condicao(q, { permitido, acesso });
	const [tot] = await consultar(`SELECT COUNT(*) total, SUM(${filtros.SQL.qtdLinhas()}) linhas, SUM(${filtros.SQL.baseInforme()}) base,
		SUM(${filtros.SQL.irInforme()}) ir, SUM(${filtros.SQL.aluguelDimob()}) aluguel FROM ${filtros.FROM()} WHERE ${c.sql}`, c.repl);
	const resposta = { total: n(tot.total), totais: { linhas: n(tot.linhas), base_informe: centavos(tot.base), ir_informe: centavos(tot.ir), aluguel_dimob: centavos(tot.aluguel) } };
	if (q.somente_total === '1' || q.somente_total === 1) return resposta;

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((k) => catalogo[k].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS()} ${colunasGrid.selectExtra(catalogo, extras)} FROM ${filtros.FROM()}
		WHERE ${c.sql} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, c.repl);
	return { ...resposta, data: linhas.map(normalizar) };
}

/** Ordem pelo número, só se o usuário a vê; ErroImpostoRenda 'nao_encontrado' (404) se não. */
async function lerOuFalhar(id, acesso = {}, opcoes = {}) {
	const codigo = inteiro(id);
	const c = condicao({ ids: String(codigo || 0) }, { acesso });
	const [r] = codigo ? await consultar(`SELECT ${CAMPOS()} FROM ${filtros.FROM()} WHERE ${c.sql}`, c.repl, opcoes) : [];
	if (!r) throw new ErroImpostoRenda('nao_encontrado', 'Ordem IRPF não encontrada (pode ter sido excluída ou ser de uma empresa não liberada para você).');
	return normalizar(r);
}

/** Última geração registrada pelo SAX Web (auditoria): quem, quando e o escopo. */
async function ultimaGeracao(id) {
	const [l] = await consultar(`SELECT DATA_HORA data_hora, APELIDO apelido, ALTERACOES alteracoes FROM ${XLOG()}.log_alteracao
		WHERE TABELA = 'ordens_irpf' AND REGISTRO_ID = :id AND ALTERACOES LIKE :campo ORDER BY ID DESC LIMIT 1`,
	{ id: String(inteiro(id)), campo: '%"campo":"geracao"%' }).catch(() => []);
	if (!l) return null;
	let texto = '';
	try { texto = ((JSON.parse(l.alteracoes) || []).find((a) => a.campo === 'geracao') || {}).para || ''; } catch (e) { /* sem detalhe */ }
	return { data_hora: t(l.data_hora), usuario: t(l.apelido), descricao: texto };
}

/** GET /imposto_renda/:id/resumo — prévia: a ordem, totais do movimento, pares e quem gerou. */
async function resumo(id, acesso = {}) {
	const r = await lerOuFalhar(id, acesso);
	const [x] = await consultar(`SELECT COUNT(*) pares, COUNT(DISTINCT LIG_ID_LOCATARIO) locatarios FROM mvto_irpf_cnpj
		WHERE EXERCICIO = :ano AND LIG_ID_FILIAL = :filial`, { ano: r.ano, filial: r.filial });
	return {
		...r,
		qtd_pares: n(x && x.pares),
		qtd_locatarios: n(x && x.locatarios),
		ultima_geracao_web: await ultimaGeracao(r.id),
		em_andamento: await geracao.geracaoEmAndamento(r.filial, r.ano),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Movimento do ano: pares proprietário × locatário (quadro do desktop, sqlConsCnpj) e meses de um par
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * GET /imposto_renda/:id/pares — mvto_irpf_cnpj do ano e empresa da ordem com o CPF/CNPJ do proprietário e do locatário,
 * o imóvel e os totais do par (mvto_irpf_dimob). q: { texto, proprietario, offset, limit (-1 = todos) }.
 */
async function pares(id, acesso = {}, q = {}) {
	const r = await lerOuFalhar(id, acesso);
	const where = ['a.EXERCICIO = :ano', 'a.LIG_ID_FILIAL = :filial'];
	const repl = { ano: r.ano, filial: r.filial };
	if (inteiro(q.proprietario)) { where.push('a.LIG_ID_PROPRIETARIO = :prop'); repl.prop = inteiro(q.proprietario); }
	const texto = t(q.texto).slice(0, 100);
	if (texto) {
		repl.texto = `%${texto}%`;
		const busca = ['f.RAZAO_SOCIAL LIKE :texto', 'f.NOME_FANTASIA LIKE :texto', 'c.NOME LIKE :texto', 'c.APELIDO LIKE :texto', 'b.NUMERO LIKE :texto',
			'f.CNPJ LIKE :texto', 'c.CPF LIKE :texto'];
		if (/^\d+$/.test(texto)) {
			busca.unshift('a.LIG_ID_PROPRIETARIO = :numero', 'a.LIG_ID_LOCATARIO = :numero', 'a.LIG_ID_LOCACAO = :numero');
			repl.numero = Number(texto);
		}
		where.push(`(${busca.join(' OR ')})`);
	}
	const from = `FROM mvto_irpf_cnpj a
		LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = a.LIG_ID_LOCATARIO
		LEFT JOIN ${filtros.publico()}.cad_forn f ON f.CODIGO = a.LIG_ID_PROPRIETARIO
		LEFT JOIN boxes b ON b.ID_BOX = a.LIG_ID_IMOVEL
		WHERE ${where.join(' AND ')}`;
	const [tot] = await consultar(`SELECT COUNT(*) total, COUNT(DISTINCT a.LIG_ID_PROPRIETARIO) proprietarios ${from}`, repl);
	const limite = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${Math.min(limite, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT a.ID_CONTROLE id, a.LIG_ID_PROPRIETARIO proprietario, TRIM(f.RAZAO_SOCIAL) proprietario_razao,
			TRIM(f.NOME_FANTASIA) proprietario_fantasia, TRIM(f.CNPJ) proprietario_documento, a.LIG_ID_LOCATARIO locatario, TRIM(c.NOME) locatario_nome,
			TRIM(c.APELIDO) locatario_apelido, TRIM(c.CPF) locatario_documento, a.LIG_ID_LOCACAO locacao, a.LIG_ID_IMOVEL imovel, TRIM(b.NUMERO) imovel_nome,
			(SELECT COUNT(*) FROM mvto_irpf_dimob d WHERE d.EXERCICIO = a.EXERCICIO AND d.LIG_ID_FILIAL = a.LIG_ID_FILIAL
				AND d.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND d.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO) meses,
			(SELECT SUM(d.VALOR_ALUGUEL_DIMOB) FROM mvto_irpf_dimob d WHERE d.EXERCICIO = a.EXERCICIO AND d.LIG_ID_FILIAL = a.LIG_ID_FILIAL
				AND d.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND d.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO) aluguel_dimob,
			(SELECT SUM(d.BASE_CALCULO) FROM mvto_irpf_dimob d WHERE d.EXERCICIO = a.EXERCICIO AND d.LIG_ID_FILIAL = a.LIG_ID_FILIAL
				AND d.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND d.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO) base_informe,
			(SELECT SUM(d.VALOR_IR) FROM mvto_irpf_dimob d WHERE d.EXERCICIO = a.EXERCICIO AND d.LIG_ID_FILIAL = a.LIG_ID_FILIAL
				AND d.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND d.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO) ir_informe,
			(SELECT SUM(d.EMPRESA_ASSUME = 'S') FROM mvto_irpf_dimob d WHERE d.EXERCICIO = a.EXERCICIO AND d.LIG_ID_FILIAL = a.LIG_ID_FILIAL
				AND d.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND d.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO) empresa_assume
		${from} ORDER BY f.RAZAO_SOCIAL, c.NOME, a.LIG_ID_LOCACAO ${pagina}`, repl);
	return {
		ordem: r,
		total: n(tot.total),
		proprietarios: n(tot.proprietarios),
		data: linhas.map((l) => ({
			id: n(l.id), proprietario: n(l.proprietario),
			proprietario_nome: nomeValido(l.proprietario_razao) || nomeValido(l.proprietario_fantasia) || `Fornecedor ${n(l.proprietario)}`,
			proprietario_documento: t(l.proprietario_documento), locatario: n(l.locatario),
			locatario_nome: n(l.locatario) ? nomeValido(l.locatario_nome) || nomeValido(l.locatario_apelido) || `Cliente ${n(l.locatario)}` : '',
			locatario_documento: t(l.locatario_documento), locacao: n(l.locacao), imovel: n(l.imovel), imovel_nome: t(l.imovel_nome),
			meses: n(l.meses), aluguel_dimob: centavos(l.aluguel_dimob), base_informe: centavos(l.base_informe), ir_informe: centavos(l.ir_informe),
			empresa_assume: n(l.empresa_assume),
		})),
	};
}

/** GET /imposto_renda/:id/meses?proprietario=&locacao= — as linhas do movimento de um par, mês a mês. */
async function meses(id, acesso = {}, q = {}) {
	const r = await lerOuFalhar(id, acesso);
	const prop = inteiro(q.proprietario);
	const loc = Math.max(parseInt(q.locacao, 10) || 0, 0);
	if (!prop) throw new ErroImpostoRenda('invalido', 'Informe o proprietário.');
	const linhas = await consultar(`SELECT d.ID_CONTROLE id, d.COMPETENCIA competencia, d.LIG_ID_LOCATARIO locatario, TRIM(c.NOME) locatario_nome,
			d.LIG_ID_IMOVEL imovel, TRIM(b.NUMERO) imovel_nome, d.VALOR_ALUGUEL_DIMOB aluguel_dimob, d.VALOR_TAXA_DIMOB taxa_dimob, d.VALOR_IR_DIMOB ir_dimob,
			d.BASE_CALCULO base_informe, d.VALOR_TAXA taxa_informe, d.VALOR_IR ir_informe, d.EMPRESA_ASSUME empresa_assume, d.MES_INFORME mes_informe,
			TRIM(d.OBSERVACAO) observacao, ${dataSql('d.DATA_CADASTRO')} data_cadastro
		FROM mvto_irpf_dimob d
		LEFT JOIN ${filtros.publico()}.cad_clie c ON c.CODIGO = d.LIG_ID_LOCATARIO
		LEFT JOIN boxes b ON b.ID_BOX = d.LIG_ID_IMOVEL
		WHERE d.EXERCICIO = :ano AND d.LIG_ID_FILIAL = :filial AND d.LIG_ID_PROPRIETARIO = :prop AND d.LIG_ID_LOCACAO = :loc
		ORDER BY d.COMPETENCIA, d.LIG_ID_IMOVEL, d.ID_CONTROLE`, { ano: r.ano, filial: r.filial, prop, loc });
	return {
		ordem: r,
		data: linhas.map((l) => ({
			id: n(l.id), competencia: n(l.competencia), locatario: n(l.locatario), locatario_nome: t(l.locatario_nome), imovel: n(l.imovel),
			imovel_nome: t(l.imovel_nome), aluguel_dimob: centavos(l.aluguel_dimob), taxa_dimob: centavos(l.taxa_dimob), ir_dimob: centavos(l.ir_dimob),
			base_informe: centavos(l.base_informe), taxa_informe: centavos(l.taxa_informe), ir_informe: centavos(l.ir_informe),
			empresa_assume: t(l.empresa_assume).toUpperCase() === 'S' ? 'S' : 'N', mes_informe: n(l.mes_informe), observacao: t(l.observacao),
			data_cadastro: l.data_cadastro || '',
		})),
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Nova ordem, alterar e excluir (u_cadastroOrdensIrpf.pas / btnExcluirClick)
 * ------------------------------------------------------------------------------------------------------------- */

/** GET /imposto_renda/opcoes — empresas liberadas e o ano padrão (ano passado, como o desktop). */
function opcoes(empresas, filialDoLogin = 0) {
	const doLogin = empresas.some((e) => e.filial === n(filialDoLogin)) ? n(filialDoLogin) : (empresas[0] ? empresas[0].filial : 0);
	return { empresas, filial_inicial: doLogin, ano_inicial: anoAtual() - 1 };
}

/** Confere os dados da ordem. d: { filial, ano, exercicio_ir }. Lança 'invalido' (422) com a lista dos problemas. */
async function validar(d = {}, acesso = {}) {
	const erros = [];
	const p = { filial: inteiro(d.filial), ano: inteiro(d.ano), exercicio_ir: inteiro(d.exercicio_ir) };
	if (!p.filial) erros.push('Escolha a empresa.');
	else {
		const [e] = await consultar('SELECT FILIAL f FROM empresas WHERE FILIAL = :f', { f: p.filial });
		if (!e) erros.push(`Empresa ${p.filial} não encontrada.`);
		else if (!liberada(acesso, p.filial)) erros.push(`A empresa ${p.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	if (!p.ano) erros.push('Informe o ano-calendário.');
	else if (p.ano < 2000 || p.ano > anoAtual()) erros.push(`O ano-calendário precisa estar entre 2000 e ${anoAtual()}.`);
	if (!p.exercicio_ir && p.ano) p.exercicio_ir = p.ano + 1;
	if (p.ano && p.exercicio_ir !== p.ano + 1) erros.push(`O exercício da declaração é o ano seguinte ao ano-calendário (${p.ano + 1}).`);
	if (erros.length) throw new ErroImpostoRenda('invalido', erros.join(' '), { erros });
	return p;
}

/** Outra ordem da mesma empresa e ano (o número, ou 0). */
async function duplicada(p, id = 0, op = {}) {
	const [r] = await consultar(`SELECT ID_ORDEM id FROM ordens_irpf WHERE LIG_ID_FILIAL = :filial AND EXERCICIO = :ano AND ID_ORDEM <> :id
		ORDER BY ID_ORDEM LIMIT 1`, { filial: p.filial, ano: p.ano, id: n(id) }, op);
	return r ? n(r.id) : 0;
}

/**
 * Grava a ordem (nova ou alterar `id`). Mudar a empresa ou o ano de uma ordem com movimento gerado não é aceito (409): o
 * movimento é do ano e da empresa da ordem e ficaria sem ordem. Devolve { id, novo, antes, depois }.
 */
async function salvar(dados = {}, { acesso = {}, id = 0 } = {}) {
	const codigo = inteiro(id);
	const antes = codigo ? await lerOuFalhar(codigo, acesso) : null;
	const p = await validar(dados, acesso);
	const outra = await duplicada(p, codigo);
	if (outra) throw new ErroImpostoRenda('duplicado', `Já existe a ordem ${outra} do ano-calendário ${p.ano} para a empresa ${p.filial} (exercício ${p.ano + 1}).`, { ordem: outra });
	if (antes && (antes.filial !== p.filial || antes.ano !== p.ano) && antes.qtd_linhas > 0) {
		throw new ErroImpostoRenda('bloqueado', `A ordem ${codigo} tem ${antes.qtd_linhas} linha(s) de movimento gerado em ${antes.ano} da empresa ${antes.filial}: a empresa e o ano não podem ser trocados. Exclua a ordem (o movimento sai junto) e cadastre outra.`);
	}
	if (antes && await geracao.geracaoEmAndamento(antes.filial, antes.ano)) {
		throw new ErroImpostoRenda('bloqueado', `A geração do movimento de ${antes.ano} da empresa ${antes.filial} está em andamento. Tente de novo quando ela terminar.`);
	}
	const data = hoje();
	let numero = codigo;
	if (codigo) {
		await executar(`UPDATE ordens_irpf SET LIG_ID_FILIAL = :filial, EXERCICIO = :ano, EXERCICIO_IR = :exercicio_ir, DATA_ALTERACAO = :data
			WHERE ID_ORDEM = :id`, { ...p, data, id: codigo });
	} else {
		const [novo] = await principal.query(`INSERT INTO ordens_irpf (LIG_ID_FILIAL, EXERCICIO, EXERCICIO_IR, DEFINITIVO, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:filial, :ano, :exercicio_ir, 'N', :data, :data)`, { replacements: { ...p, data }, type: QueryTypes.INSERT });
		numero = n(novo);
		if (!numero) throw new Error('A ordem não recebeu número.');
	}
	return { id: numero, novo: !codigo, antes, depois: await lerOuFalhar(numero, acesso) };
}

/**
 * Exclui as ordens com o movimento do ano/empresa de cada uma (mvto_irpf_cnpj e mvto_irpf_dimob), numa transação. Tudo
 * ou nada: se alguma não for encontrada ou estiver gerando, nenhuma é excluída. Como o desktop, as marcas do ano nos
 * recebimentos e pagamentos ficam (a próxima geração do ano as limpa). Devolve as ordens excluídas (o "antes").
 */
async function excluir(ids, acesso = {}) {
	const lista = listaIds(ids);
	if (!lista.length) throw new ErroImpostoRenda('invalido', 'Selecione ao menos uma ordem.');
	const antes = [];
	const problemas = [];
	for (const id of lista) {
		try {
			const r = await lerOuFalhar(id, acesso);
			if (await geracao.geracaoEmAndamento(r.filial, r.ano)) problemas.push({ id, motivo: `a geração do movimento de ${r.ano} da empresa ${r.filial} está em andamento` });
			else antes.push(r);
		} catch (erro) {
			if (!(erro instanceof ErroImpostoRenda)) throw erro;
			problemas.push({ id, motivo: 'não encontrada (pode ter sido excluída ou ser de uma empresa não liberada para você)' });
		}
	}
	if (problemas.length) {
		const naoAchadas = problemas.every((x) => x.motivo.startsWith('não encontrada'));
		throw new ErroImpostoRenda(naoAchadas && lista.length === 1 ? 'nao_encontrado' : 'bloqueado',
			`Nenhuma ordem foi excluída. ${problemas.map((x) => `Ordem ${x.id}: ${x.motivo}.`).join(' ')}`, { ordens: problemas });
	}
	await principal.transaction(async (transaction) => {
		for (const r of antes) {
			const repl = { ano: r.ano, filial: r.filial };
			await executar('DELETE FROM mvto_irpf_cnpj WHERE EXERCICIO = :ano AND LIG_ID_FILIAL = :filial', repl, { transaction });
			await executar('DELETE FROM mvto_irpf_dimob WHERE EXERCICIO = :ano AND LIG_ID_FILIAL = :filial', repl, { transaction });
			await executar('DELETE FROM ordens_irpf WHERE ID_ORDEM = :id', { id: r.id }, { transaction });
		}
	});
	return antes;
}

/** Texto da ordem para a auditoria e as mensagens. */
const descrever = (r) => `${r.filial} - ${r.empresa_nome} · ano-calendário ${r.ano} (exercício ${r.exercicio_ir})`;

module.exports = {
	ErroImpostoRenda, listar, lerOuFalhar, resumo, pares, meses, opcoes, validar, salvar, excluir, descrever, ultimaGeracao,
	_interno: { condicao, ordenacao, normalizar, condicaoFilial, duplicada },
};
