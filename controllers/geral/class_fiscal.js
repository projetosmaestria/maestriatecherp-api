const { QueryTypes } = require('sequelize');
const db_publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosClass = require('./class_fiscal_filtros');

/*
 * Cadastros > Classificações fiscais (NCM). Tabela class_fiscal do banco público, usada por produtos, grades e
 * regras fiscais. Não tem situação ativa/inativa: classificação em uso não é excluída (altere os cadastros que a
 * usam). O desktop grava 01/01/1981 como "sem fim de vigência"; a tela mostra vazio.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_publico.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Legislações > Federais > 087
const PERMISSAO = {
	consultar: { codigo: '087.01', nome: 'Consultar' },
	novo: { codigo: '087.02', nome: 'Novo' },
	alterar: { codigo: '087.03', nome: 'Alterar' },
	excluir: { codigo: '087.04', nome: 'Excluir' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Legislações &gt; Federais &gt; 087 - Classificações fiscais';

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
	});
}

const LOG = {
	tabela: 'class_fiscal',
	entidade: 'Classificação fiscal',
	rotulos: {
		ncm: 'NCM', ex: 'EX', descricao: 'Descrição', data_inicio: 'Início da vigência', data_fim: 'Fim da vigência',
		numero_ato: 'Número do ato', ano_ato: 'Ano do ato', codigo_efd: 'Código EFD-Contribuições', gerar_efd: 'Gera contribuição previdenciária (EFD)',
	},
};

const SEM_FIM = '1981-01-01'; // valor que o desktop grava no fim da vigência para "sem data"
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > SEM_FIM ? String(v) : '');
const dataBr = (d) => (dataValida(d) ? d.split('-').reverse().join('/') : '');
const soDigitos = (t) => String(t ?? '').replace(/\D/g, '');

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

const ORDENACOES = { codigo: 'c.CODIGO', ncm: 'c.NCM', ex: 'c.EX', descricao: 'c.DESCRICAO', data_inicio: 'c.DATA_INICIO', produtos: 'produtos' };

function ordenacao(param, extras = []) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || (extras.includes(o.campo) ? `\`col_${o.campo}\`` : null));
		if (campo) {
			const dir = String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			return `${campo} ${dir}, c.NCM ${dir}, c.EX ${dir}`;
		}
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'c.NCM ASC, c.EX ASC';
}

function paraTela(l) {
	return {
		codigo: helper.verificarCodificarPk(l.codigo),
		ncm: String(l.ncm || '').trim(),
		ex: String(l.ex || '').trim(),
		descricao: l.descricao || '',
		data_inicio: dataValida(l.data_inicio) || null,
		data_fim: dataValida(l.data_fim) || null,
		numero_ato: l.numero_ato || '',
		ano_ato: l.ano_ato || '',
		codigo_efd: Number(l.codigo_efd) || null,
		gerar_efd: l.gerar_efd === 'S' ? 'S' : 'N',
		codigo_ibpt: l.codigo_ibpt ?? null,
		...(l.produtos !== undefined ? { produtos: Number(l.produtos) || 0 } : {}),
	};
}

const COLUNAS = `c.CODIGO AS codigo, c.NCM AS ncm, c.EX AS ex, CONVERT(c.DESCRICAO USING utf8) AS descricao,
	DATE_FORMAT(c.DATA_INICIO, '%Y-%m-%d') AS data_inicio, DATE_FORMAT(c.DATA_FIM, '%Y-%m-%d') AS data_fim,
	c.NUMERO_ATO AS numero_ato, c.ANO_ATO AS ano_ato, c.CODIGO_EFD AS codigo_efd, c.GERAR_EFD AS gerar_efd, c.CODIGO_IBPT AS codigo_ibpt`;

/**
 * GET /class_fiscal?texto=&uso=S|N&avancado=&colunas=&somente_total=1&ordem=&offset=&limit=
 * Sem permissão de consulta exigida: a busca é usada pelos cadastros de produto e grade.
 * `texto` procura no NCM (com ou sem pontos), na descrição e no código; `uso` S = usadas por produtos, N = sem uso.
 * `avancado`: filtro avançado (JSON, catálogo em class_fiscal_filtros.js, 422 se inválido); `colunas`: colunas
 * escolhidas na grid (devolvidas como col_<chave>); `somente_total=1`: só a contagem.
 */
module.exports.index = async function (req, res) {
	try {
		const filtros = [];
		const valores = {};
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			const digitos = soDigitos(texto);
			valores.texto = `%${texto}%`;
			const partes = ['c.DESCRICAO LIKE :texto', 'c.NCM LIKE :texto'];
			if (digitos && /^[\d.\s-]+$/.test(texto)) {
				valores.digitos = `${digitos}%`;
				partes.push("REPLACE(c.NCM, '.', '') LIKE :digitos");
				if (digitos.length <= 6) { valores.codigoTexto = Number(digitos); partes.push('c.CODIGO = :codigoTexto'); }
			}
			filtros.push(`(${partes.join(' OR ')})`);
		}
		if (req.query.uso === 'S') filtros.push(`EXISTS (SELECT 1 FROM ${P()}_publico.cad_prod p WHERE p.CLASS_FISCAL = c.CODIGO)`);
		if (req.query.uso === 'N') filtros.push(`NOT EXISTS (SELECT 1 FROM ${P()}_publico.cad_prod p WHERE p.CLASS_FISCAL = c.CODIGO)`);
		await filtrosClass.carregarTabelas();
		if (req.query.avancado) {
			try {
				const compilado = compilar(req.query.avancado, filtrosClass.campos(), { permitido: await filtrosClass.permitido(req) });
				if (compilado.sql) {
					filtros.push(compilado.sql);
					Object.assign(valores, compilado.repl);
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const onde = filtros.length ? filtros.join(' AND ') : '1 = 1';
		const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${P()}_publico.class_fiscal c WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total) });

		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const catalogo = filtrosClass.colunas();
		const extras = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas).filter((c) => catalogo[c].sql) : [];

		const linhas = await consultar(`
			SELECT ${COLUNAS}, ${filtrosClass.SQL.produtos()} AS produtos${colunasGrid.selectExtra(catalogo, extras)}
			  FROM ${P()}_publico.class_fiscal c
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, extras)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });
		res.json({ total: Number(total), data: linhas.map((l) => ({ ...paraTela(l), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`] ?? null])) })) });
	} catch (erro) {
		console.error('Erro ao listar classificações fiscais:', erro);
		res.status(500).json({ message: 'Erro ao listar as classificações fiscais.' });
	}
};

/** GET /class_fiscal/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosClass.catalogo(req, res);

// Regras fiscais que usam a classificação (Mais ações > Regras fiscais que a usam): [banco, tabela, coluna, nome, chave]
const REGRAS = USOS_REGRAS();
function USOS_REGRAS() {
	return [
		['publico', 'regras_icms', 'CLASS_FISCAL', 'ICMS'],
		['publico', 'regras_ipi_ii', 'CLASS_FISCAL', 'IPI/II'],
		['publico', 'regras_cfop', 'CLASS_FISCAL', 'CFOP'],
		['publico', 'regras_cofins', 'CLASS_FISCAL', 'Cofins/PIS/CSLL'],
		['publico', 'regras_contribprev', 'CLASS_FISCAL', 'Contribuição previdenciária'],
		['publico', 'regras_desconto', 'CLASSIFICACAO_FISCAL_ID', 'Desconto', 'ID'],
		['publico', 'regras_fcp', 'CLASS_FISCAL', 'FCP'],
		['principal', 'regras_fcp', 'CLASS_FISCAL', 'FCP'],
		['principal', 'regras_comis', 'CLASS_FISCAL', 'Comissão'],
		['principal', 'regras_liberacao', 'CLASS_FISCAL', 'Liberação de venda'],
		['principal', 'regra_ibscbs', 'CLASSIFICACAO_FISCAL_ID', 'IBS/CBS', 'ID'],
	];
}

/**
 * GET /class_fiscal/:id/regras?offset=&limit= — regras fiscais que usam a classificação (tipo, código da regra e
 * quantas), para a janela da listagem. Tabela ausente na base é ignorada.
 */
module.exports.regras = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const colunas = await colunasDoBanco();
		const partes = REGRAS.filter(([banco, tabela, coluna, , chave = 'CODIGO']) => colunas.has(`${P()}_${banco}.${tabela}.${coluna}`.toLowerCase())
			&& colunas.has(`${P()}_${banco}.${tabela}.${chave}`.toLowerCase()))
			.map(([banco, tabela, coluna, nome, chave = 'CODIGO']) => `SELECT '${nome}' AS tipo, ${chave} AS regra FROM ${P()}_${banco}.${tabela} WHERE ${coluna} = :codigo`);
		if (!partes.length) return res.json({ total: 0, data: [] });
		const uniao = partes.join(' UNION ALL ');
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM (${uniao}) u`, { codigo });
		const linhas = await consultar(`SELECT tipo, regra FROM (${uniao}) u ORDER BY tipo, regra LIMIT :limit OFFSET :offset`, { codigo, limit, offset });
		const resumo = await consultar(`SELECT tipo, COUNT(*) qtd FROM (${uniao}) u GROUP BY tipo ORDER BY tipo`, { codigo });
		res.json({ total: Number(total), data: linhas, resumo });
	} catch (erro) {
		console.error('Erro ao listar as regras da classificação fiscal:', erro);
		res.status(500).json({ message: 'Erro ao listar as regras fiscais da classificação.' });
	}
};

/** GET /class_fiscal/:id — com a quantidade de produtos que a usam e os 10 mais recentes. */
module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [linha] = codigo ? await consultar(`SELECT ${COLUNAS} FROM ${P()}_publico.class_fiscal c WHERE c.CODIGO = :codigo`, { codigo }) : [];
		if (!linha) return res.status(404).json({ message: 'Classificação fiscal não encontrada.' });
		const [{ produtos }] = await consultar(`SELECT COUNT(*) AS produtos FROM ${P()}_publico.cad_prod WHERE CLASS_FISCAL = :codigo`, { codigo });
		const exemplos = await consultar(`
			SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, ATIVO AS ativo
			  FROM ${P()}_publico.cad_prod WHERE CLASS_FISCAL = :codigo ORDER BY CODIGO DESC LIMIT 10`, { codigo });
		res.json({ ...paraTela(linha), produtos: Number(produtos), produtos_exemplos: exemplos, usos: await usosDaClassificacao(codigo) });
	} catch (erro) {
		console.error('Erro ao consultar classificação fiscal:', erro);
		res.status(500).json({ message: 'Erro ao consultar a classificação fiscal.' });
	}
};

/** Valida o corpo e devolve as colunas a gravar; erros de campo em `erros`. */
async function montar(corpo, codigoAtual) {
	const b = corpo || {};
	const erros = [];
	const digitos = soDigitos(b.ncm);
	if (!digitos) erros.push('Informe o NCM.');
	else if (digitos.length !== 8) erros.push('NCM: informe os 8 dígitos (ex.: 8539.51.00).');
	const ncm = digitos.length === 8 ? `${digitos.slice(0, 4)}.${digitos.slice(4, 6)}.${digitos.slice(6)}` : '';
	const exDigitos = soDigitos(b.ex);
	if (exDigitos.length > 2) erros.push('EX: até 2 dígitos.');
	const ex = (exDigitos || '0').padStart(2, '0').slice(-2);
	const descricao = paraLatin1(b.descricao).trim();
	if (!descricao) erros.push('Informe a descrição.');
	if (descricao.length > 5000) erros.push('Descrição: até 5000 caracteres.');

	const dataInicio = dataValida(b.data_inicio);
	const dataFim = dataValida(b.data_fim);
	if (b.data_inicio && !dataInicio) erros.push('Início da vigência: data inválida.');
	if (b.data_fim && !dataFim) erros.push('Fim da vigência: data inválida.');
	if (dataInicio && dataFim && dataFim < dataInicio) erros.push('O fim da vigência não pode ser antes do início.');
	const numeroAto = paraLatin1(b.numero_ato).trim();
	if (numeroAto.length > 10) erros.push('Número do ato: até 10 caracteres.');
	const anoAto = soDigitos(b.ano_ato);
	if (b.ano_ato && anoAto.length !== 4) erros.push('Ano do ato: informe os 4 dígitos.');
	const codigoEfd = b.codigo_efd === '' || b.codigo_efd == null ? null : parseInt(b.codigo_efd, 10);
	if (codigoEfd !== null && (!Number.isInteger(codigoEfd) || codigoEfd < 0)) erros.push('Código EFD-Contribuições: informe um número inteiro.');
	const gerarEfd = b.gerar_efd === 'S' ? 'S' : 'N';

	if (ncm) {
		const [dup] = await consultar(
			`SELECT CODIGO AS codigo FROM ${P()}_publico.class_fiscal WHERE NCM = :ncm AND EX = :ex AND CODIGO <> :codigo LIMIT 1`,
			{ ncm, ex, codigo: codigoAtual || 0 });
		if (dup) erros.push(`Já existe a classificação ${ncm}${ex !== '00' ? ` ex ${ex}` : ''} (código ${dup.codigo}).`);
	}
	return {
		erros,
		colunas: {
			NCM: ncm, EX: ex, DESCRICAO: descricao, DATA_INICIO: dataInicio || null, DATA_FIM: dataFim || SEM_FIM,
			NUMERO_ATO: numeroAto || null, ANO_ATO: anoAto || null, CODIGO_EFD: codigoEfd, GERAR_EFD: gerarEfd,
		},
	};
}

/** Registro lido (colunas em minúsculas) no formato das colunas gravadas. */
const paraColunas = (l) => ({
	NCM: l.ncm, EX: l.ex, DESCRICAO: l.descricao, DATA_INICIO: l.data_inicio, DATA_FIM: l.data_fim,
	NUMERO_ATO: l.numero_ato, ANO_ATO: l.ano_ato, CODIGO_EFD: l.codigo_efd, GERAR_EFD: l.gerar_efd,
});

function paraLog(c) {
	return {
		ncm: c.NCM, ex: c.EX, descricao: c.DESCRICAO, data_inicio: dataBr(c.DATA_INICIO), data_fim: dataBr(c.DATA_FIM),
		numero_ato: c.NUMERO_ATO || '', ano_ato: c.ANO_ATO || '', codigo_efd: Number(c.CODIGO_EFD) ? String(c.CODIGO_EFD) : '',
		gerar_efd: c.GERAR_EFD === 'S' ? 'Sim' : 'Não',
	};
}

function responderErros(res, erros) {
	return res.status(422).json({
		message: `<ul class="text-left mb-0">${erros.map((e) => `<li>${e.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</li>`).join('')}</ul>`,
		erros,
	});
}

/** POST /class_fiscal (087.02) */
module.exports.create = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.novo.codigo, req.userId))) return semPermissao(res, 'cadastrar classificações fiscais', PERMISSAO.novo);
		const { erros, colunas } = await montar(req.body, 0);
		if (erros.length) return responderErros(res, erros);
		const nomes = Object.keys(colunas);
		const [codigo] = await db_publico.query(
			`INSERT INTO ${P()}_publico.class_fiscal (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`,
			{ replacements: colunas, type: QueryTypes.INSERT });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: paraLog(colunas), descricao: colunas.NCM });
		res.status(201).json({ message: `Classificação fiscal ${colunas.NCM} cadastrada.`, codigo: helper.verificarCodificarPk(codigo) });
	} catch (erro) {
		console.error('Erro ao cadastrar classificação fiscal:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar a classificação fiscal. Nada foi gravado.' });
	}
};

/** PUT /class_fiscal/:id (087.03). Datas vazias mantêm o valor "sem data" do desktop. */
module.exports.update = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar.codigo, req.userId))) return semPermissao(res, 'alterar classificações fiscais', PERMISSAO.alterar);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [atual] = codigo ? await consultar(`SELECT ${COLUNAS} FROM ${P()}_publico.class_fiscal c WHERE c.CODIGO = :codigo`, { codigo }) : [];
		if (!atual) return res.status(404).json({ message: 'Classificação fiscal não encontrada.' });
		const { erros, colunas } = await montar(req.body, codigo);
		if (erros.length) return responderErros(res, erros);
		if (!colunas.DATA_INICIO && !dataValida(atual.data_inicio)) delete colunas.DATA_INICIO;
		if (colunas.DATA_FIM === SEM_FIM && !dataValida(atual.data_fim)) delete colunas.DATA_FIM;

		await db_publico.query(
			`UPDATE ${P()}_publico.class_fiscal SET ${Object.keys(colunas).map((n) => `${n} = :${n}`).join(', ')} WHERE CODIGO = :codigo`,
			{ replacements: { ...colunas, codigo } });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(paraColunas(atual)), depois: paraLog({ ...paraColunas(atual), ...colunas }), descricao: colunas.NCM });
		res.json({ message: `Classificação fiscal ${colunas.NCM} alterada.`, codigo: helper.verificarCodificarPk(codigo) });
	} catch (erro) {
		console.error('Erro ao alterar classificação fiscal:', erro);
		res.status(500).json({ message: 'Erro ao alterar a classificação fiscal. Nada foi gravado.' });
	}
};

/* Onde a classificação é usada: [banco, tabela, colunas, descrição]. Tabela ausente no cliente é ignorada. */
const USOS = [
	['publico', 'cad_prod', ['CLASS_FISCAL'], 'produtos'],
	['publico', 'grades', ['CLASS_FISCAL'], 'grades'],
	['publico', 'cad_padr', ['CLASSIFICACAO_FISCAL_ID'], 'tabelas padronizadas'],
	['publico', 'regras_icms', ['CLASS_FISCAL'], 'regras de ICMS'],
	['publico', 'regras_ipi_ii', ['CLASS_FISCAL'], 'regras de IPI/II'],
	['publico', 'regras_cfop', ['CLASS_FISCAL'], 'regras de CFOP'],
	['publico', 'regras_cofins', ['CLASS_FISCAL'], 'regras de Cofins/PIS/CSLL'],
	['publico', 'regras_contribprev', ['CLASS_FISCAL'], 'regras de contribuição previdenciária'],
	['publico', 'regras_desconto', ['CLASSIFICACAO_FISCAL_ID'], 'regras de desconto'],
	['publico', 'regras_fcp', ['CLASS_FISCAL'], 'regras de FCP'],
	['principal', 'regras_fcp', ['CLASS_FISCAL'], 'regras de FCP'],
	['principal', 'regras_comis', ['CLASS_FISCAL'], 'regras de comissão'],
	['principal', 'regras_liberacao', ['CLASS_FISCAL'], 'regras de liberação de venda'],
	['principal', 'regra_ibscbs', ['CLASSIFICACAO_FISCAL_ID'], 'regras de IBS/CBS'],
	['principal', 'regra_comis_marketplace', ['CLASS_FISCAL_ID'], 'comissão de marketplace'],
	['principal', 'regra_comis_marketplace_clasfiscal', ['CLASFISCAL_ID'], 'comissão de marketplace'],
	['principal', 'transacoes', ['CLASS_FISCAL'], 'transações'],
];

let colunasExistentes = null;
async function colunasDoBanco() {
	if (colunasExistentes) return colunasExistentes;
	const linhas = await consultar(
		`SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA IN (:bancos)`,
		{ bancos: ['principal', 'publico'].map((b) => `${P()}_${b}`) });
	colunasExistentes = new Set(linhas.map((l) => `${l.s}.${l.t}.${l.c}`.toLowerCase()));
	return colunasExistentes;
}

async function usosDaClassificacao(codigo) {
	const colunas = await colunasDoBanco();
	const usos = [];
	for (const [banco, tabela, campos, descricao] of USOS) {
		const validos = campos.filter((c) => colunas.has(`${P()}_${banco}.${tabela}.${c}`.toLowerCase()));
		if (!validos.length) continue;
		const [linha] = await consultar(
			`SELECT COUNT(*) AS qtd FROM ${P()}_${banco}.${tabela} WHERE ${validos.map((c) => `${c} = :codigo`).join(' OR ')}`, { codigo });
		const qtd = Number(linha && linha.qtd) || 0;
		if (qtd) {
			const existente = usos.find((u) => u.descricao === descricao);
			if (existente) existente.qtd += qtd; else usos.push({ descricao, qtd });
		}
	}
	return usos.map((u) => `${u.descricao} (${u.qtd.toLocaleString('pt-BR')})`);
}

/** DELETE /class_fiscal/:ids (087.04) — tudo ou nada: com alguma em uso, nenhuma é excluída (409). */
module.exports.delete = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.excluir.codigo, req.userId))) return semPermissao(res, 'excluir classificações fiscais', PERMISSAO.excluir);
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
		const linhas = ids.length ? await consultar(`SELECT ${COLUNAS} FROM ${P()}_publico.class_fiscal c WHERE c.CODIGO IN (:ids)`, { ids }) : [];
		if (!linhas.length) return res.status(404).json({ message: 'Classificação fiscal não encontrada.' });

		const bloqueados = [];
		for (const l of linhas) {
			const usos = await usosDaClassificacao(Number(l.codigo));
			if (usos.length) bloqueados.push(`${l.ncm}${l.ex && l.ex !== '00' ? ` ex ${l.ex}` : ''}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			const nenhum = linhas.length > 1 ? ' Nenhuma das selecionadas foi excluída.' : '';
			return res.status(409).json({ message: `Classificação fiscal em uso não pode ser excluída; troque a classificação desses cadastros antes.${nenhum} ${bloqueados.join('; ')}`, bloqueados });
		}

		const codigos = linhas.map((l) => Number(l.codigo));
		await db_publico.query(`DELETE FROM ${P()}_publico.class_fiscal WHERE CODIGO IN (:codigos)`, { replacements: { codigos } });
		for (const l of linhas) {
			await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: paraLog(paraColunas(l)), descricao: l.ncm });
		}
		res.json({ message: `${codigos.length} classificação(ões) fiscal(is) excluída(s).` });
	} catch (erro) {
		const msg = String((erro && erro.parent && erro.parent.sqlMessage) || (erro && erro.message) || '');
		if (/foreign key constraint fails/i.test(msg)) {
			return res.status(409).json({ message: 'A classificação fiscal ainda é usada em outro cadastro do SAX. Nada foi excluído.' });
		}
		console.error('Erro ao excluir classificação fiscal:', erro);
		res.status(500).json({ message: 'Erro ao excluir a classificação fiscal. Nada foi excluído.' });
	}
};
