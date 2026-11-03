const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosCamex = require('./camex_filtros');

/*
 * Vendas > Tributações > Tabela Camex (tabela camex do banco principal, a mesma do SAX desktop).
 * Cada item liga um NCM (com a exceção EX) a uma descrição e a uma alíquota. A emissão de notas do desktop consulta a
 * tabela pelo NCM do produto: com origem importada (1, 2, 3, 6, 7 ou 8) e o NCM na lista, usa 4% como alíquota
 * interestadual no DIFAL. Nenhuma tabela tem chave para a camex, então a exclusão é sempre possível.
 * A atualização pelos scripts versionados da Xkey (versao_script_camex) continua só no desktop; aqui só a versão é lida.
 */

const PR = () => bancoEmpresa.banco('principal');
const PU = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Parâmetros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Legislações > Federais > 473
// (o mesmo item libera também a Tabela CEST)
const PERMISSAO = {
	consultar: { codigo: '473.01', nome: 'Consultar' },
	novo: { codigo: '473.02', nome: 'Nova' },
	alterar: { codigo: '473.03', nome: 'Alterar' },
	excluir: { codigo: '473.04', nome: 'Excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Legislações &gt; Federais &gt; 473 - Tabela CAMEX / CEST';

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
	});
}

const LOG = {
	tabela: 'camex',
	entidade: 'Item da tabela Camex',
	rotulos: { ncm: 'NCM', ex: 'EX', aliquota: 'Alíquota (%)', descricao: 'Descrição', tipo: 'Origem do registro' },
};

const soDigitos = (t) => String(t ?? '').replace(/\D/g, '');
const ncmFormatado = (d) => (String(d).length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : String(d || ''));
// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

// Produtos por NCM (sem chave: o vínculo é cad_prod.CLASS_FISCAL -> class_fiscal.NCM com pontos -> camex.CODIGO_NCM)
const USO = () => `
	LEFT JOIN (SELECT REPLACE(cf.NCM, '.', '') AS ncm, COUNT(*) AS produtos,
	                  SUM(p.ORIGEM IN (${filtrosCamex.ORIGENS_IMPORTADAS.map((o) => `'${o}'`).join(', ')})) AS importados
	             FROM ${PU()}.cad_prod p JOIN ${PU()}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
	            GROUP BY REPLACE(cf.NCM, '.', '')) u ON u.ncm = ${filtrosCamex.NCM}`;
// Classificação fiscal do NCM (a de menor EX), para a descrição e o atalho
const NCM_PONTOS = `CONVERT(CONCAT(SUBSTR(${filtrosCamex.NCM}, 1, 4), '.', SUBSTR(${filtrosCamex.NCM}, 5, 2), '.', SUBSTR(${filtrosCamex.NCM}, 7, 2)) USING latin1)`;
const COLUNAS = () => `x.ID AS codigo, ${filtrosCamex.NCM} AS ncm, x.EX AS ex, x.ALIQUOTA AS aliquota, CONVERT(x.DESCRICAO USING utf8) AS descricao,
	COALESCE(NULLIF(TRIM(x.TIPO), ''), 'S') AS tipo, COALESCE(u.produtos, 0) AS produtos, COALESCE(u.importados, 0) AS importados,
	(SELECT CONVERT(cf.DESCRICAO USING utf8) FROM ${PU()}.class_fiscal cf WHERE cf.NCM = ${NCM_PONTOS} ORDER BY cf.EX LIMIT 1) AS ncm_descricao,
	(SELECT cf.CODIGO FROM ${PU()}.class_fiscal cf WHERE cf.NCM = ${NCM_PONTOS} ORDER BY cf.EX LIMIT 1) AS class_fiscal`;

const ORDENACOES = {
	codigo: 'x.ID', ncm: 'x.CODIGO_NCM', ex: 'x.EX', descricao: 'x.DESCRICAO', aliquota: 'x.ALIQUOTA',
	tipo: "COALESCE(NULLIF(TRIM(x.TIPO), ''), 'S')", produtos: 'COALESCE(u.produtos, 0)', importados: 'COALESCE(u.importados, 0)',
};

function ordenacao(param) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && ORDENACOES[o.campo];
		if (campo) {
			const dir = String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			return `${campo} ${dir}, x.CODIGO_NCM ${dir}, x.EX ${dir}, x.ID ${dir}`;
		}
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'x.CODIGO_NCM ASC, x.EX ASC, x.ID ASC';
}

// Descrições do NCM no catálogo vêm em trechos separados por ";" (capítulo; posição; ...); a última é a do item
const trechos = (t) => String(t || '').split(';').map((s) => s.replace(/^[-–\s]+/, '').trim()).filter(Boolean);

function paraTela(l) {
	const partes = trechos(l.ncm_descricao);
	return {
		codigo: helper.verificarCodificarPk(l.codigo),
		ncm: ncmFormatado(String(l.ncm || '')),
		ex: Number(l.ex) || 0,
		aliquota: l.aliquota === null || l.aliquota === undefined ? null : Number(l.aliquota),
		descricao: l.descricao || '',
		tipo: l.tipo === 'M' ? 'M' : 'S',
		produtos: Number(l.produtos) || 0,
		importados: Number(l.importados) || 0,
		ncm_descricao: partes.length ? partes[partes.length - 1] : '',
		capitulo: partes.length > 1 ? partes[0] : '',
		class_fiscal: l.class_fiscal ? helper.verificarCodificarPk(l.class_fiscal) : null,
	};
}

/** Condições da listagem (busca, origem, uso e filtro avançado); lança ErroFiltro com o filtro inválido. */
function condicoes(q, permitido) {
	const filtros = [];
	const valores = {};
	const texto = String(q.texto || '').trim();
	if (texto) {
		valores.texto = `%${texto}%`;
		const partes = ['x.DESCRICAO LIKE :texto'];
		const digitos = soDigitos(texto);
		if (digitos && /^[\d.\s-]+$/.test(texto)) {
			valores.digitos = `${digitos}%`;
			partes.push(`${filtrosCamex.NCM} LIKE :digitos`);
			if (digitos.length <= 6) { valores.codigoTexto = Number(digitos); partes.push('x.ID = :codigoTexto'); }
		}
		filtros.push(`(${partes.join(' OR ')})`);
	}
	if (q.tipo === 'M') filtros.push("x.TIPO = 'M'");
	if (q.tipo === 'S') filtros.push("COALESCE(x.TIPO, '') <> 'M'");
	if (q.uso === 'S') filtros.push('COALESCE(u.produtos, 0) > 0');
	if (q.uso === 'I') filtros.push('COALESCE(u.importados, 0) > 0');
	if (q.uso === 'N') filtros.push('COALESCE(u.produtos, 0) = 0');
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtrosCamex.campos(), { permitido });
		if (compilado.sql) {
			filtros.push(compilado.sql);
			Object.assign(valores, compilado.repl);
		}
	}
	return { onde: filtros.length ? filtros.join(' AND ') : '1 = 1', valores };
}

/**
 * GET /camex?texto=&tipo=M|S&uso=S|I|N&avancado=&somente_total=1&colunas=&ordem=&offset=&limit=
 * Sem permissão de consulta exigida: a lista é só de leitura e pode servir a buscas de outras telas.
 */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		let filtro;
		try {
			filtro = condicoes(q, await filtrosCamex.permitido(req));
		} catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
			throw erro;
		}
		const { onde, valores } = filtro;
		const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${PR()}.camex x ${USO()} WHERE ${onde}`, valores);
		if (q.somente_total === '1') return res.json({ total: Number(total) });
		// As colunas da grid são todas devolvidas pela listagem; a lista pedida só é validada pelo catálogo
		if (q.colunas) colunasGrid.colunasValidas(filtrosCamex.colunas(), q.colunas);

		const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		const todos = String(q.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), 100);
		const linhas = await consultar(`
			SELECT ${COLUNAS()}
			  FROM ${PR()}.camex x ${USO()}
			 WHERE ${onde}
			 ORDER BY ${ordenacao(q.ordem)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });
		res.json({ total: Number(total), data: linhas.map(paraTela) });
	} catch (erro) {
		console.error('Erro ao listar a tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao listar a tabela Camex.' });
	}
};

/** GET /camex/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCamex.catalogo(req, res);

/**
 * GET /camex/versao — versão da tabela no banco da empresa (última versão dos scripts da Xkey executada pelo
 * SAX desktop) e quantos itens foram incluídos à mão.
 */
module.exports.versao = async function (req, res) {
	try {
		const [ultima] = await consultar(`
			SELECT versao, DATE_FORMAT(criado_em, '%Y-%m-%d %H:%i') AS atualizada_em
			  FROM ${PR()}.versao_script_camex ORDER BY versao DESC, id DESC LIMIT 1`).catch(() => []);
		const [contagem] = await consultar(`SELECT COUNT(*) AS itens, SUM(TIPO = 'M') AS manuais FROM ${PR()}.camex`);
		res.json({
			versao: ultima ? ultima.versao : null,
			atualizada_em: ultima ? ultima.atualizada_em : null,
			itens: Number(contagem.itens) || 0,
			manuais: Number(contagem.manuais) || 0,
		});
	} catch (erro) {
		console.error('Erro ao consultar a versão da tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao consultar a versão da tabela Camex.' });
	}
};

async function lerItens(ids) {
	if (!ids.length) return [];
	return (await consultar(`SELECT ${COLUNAS()} FROM ${PR()}.camex x ${USO()} WHERE x.ID IN (:ids)`, { ids })).map(paraTela);
}

const idsDaUrl = (t) => [...new Set(String(t || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];

/** GET /camex/:id */
module.exports.read = async function (req, res) {
	try {
		const [item] = await lerItens(idsDaUrl(req.params.id).slice(0, 1));
		if (!item) return res.status(404).json({ message: 'Item da tabela Camex não encontrado.' });
		res.json(item);
	} catch (erro) {
		console.error('Erro ao consultar item da tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao consultar o item da tabela Camex.' });
	}
};

/**
 * Efeito da exclusão: NCMs que ficam sem nenhum item na tabela e os produtos importados com esses NCMs, que deixam de
 * receber a alíquota interestadual de 4% na emissão de notas do desktop.
 */
async function efeitoExclusao(ids) {
	if (!ids.length) return { ncms: [], produtos_importados: 0 };
	const ncms = await consultar(`
		SELECT LPAD(x.CODIGO_NCM, 8, '0') AS ncm
		  FROM ${PR()}.camex x
		 WHERE x.ID IN (:ids)
		   AND NOT EXISTS (SELECT 1 FROM ${PR()}.camex o WHERE o.CODIGO_NCM = x.CODIGO_NCM AND o.ID NOT IN (:ids))
		 GROUP BY x.CODIGO_NCM`, { ids });
	const lista = ncms.map((n) => n.ncm);
	if (!lista.length) return { ncms: [], produtos_importados: 0 };
	const [{ qtd }] = await consultar(`
		SELECT COUNT(*) AS qtd
		  FROM ${PU()}.cad_prod p JOIN ${PU()}.class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL
		 WHERE REPLACE(cf.NCM, '.', '') IN (:lista)
		   AND p.ORIGEM IN (:origens)`, { lista, origens: filtrosCamex.ORIGENS_IMPORTADAS });
	return { ncms: lista.map(ncmFormatado), produtos_importados: Number(qtd) || 0 };
}

/** GET /camex/exclusao/:ids — o que a exclusão afeta (para a confirmação da tela). */
module.exports.exclusao = async function (req, res) {
	try {
		const ids = idsDaUrl(req.params.ids);
		const itens = await lerItens(ids);
		res.json({ itens: itens.length, ...(await efeitoExclusao(itens.map((i) => Number(helper.verificarDecodificarPk(i.codigo))))) });
	} catch (erro) {
		console.error('Erro ao consultar o efeito da exclusão na tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao consultar os produtos afetados pela exclusão.' });
	}
};

/** Valida o corpo e devolve as colunas a gravar; problemas em `erros`. */
async function montar(corpo, codigoAtual) {
	const b = corpo || {};
	const erros = [];
	const digitos = soDigitos(b.ncm);
	if (!digitos) erros.push('Informe o NCM.');
	else if (digitos.length !== 8) erros.push('NCM: informe os 8 dígitos (ex.: 3004.90.69).');
	else {
		const [cf] = await consultar(`SELECT CODIGO FROM ${PU()}.class_fiscal WHERE REPLACE(NCM, '.', '') = :digitos LIMIT 1`, { digitos });
		if (!cf) erros.push(`NCM ${ncmFormatado(digitos)}: não está cadastrado em Classificações fiscais.`);
	}
	const exTexto = String(b.ex ?? '').trim();
	const ex = exTexto === '' ? 0 : Number(exTexto);
	if (!Number.isInteger(ex) || ex < 0 || ex > 999) erros.push('EX: informe um número inteiro de 0 a 999.');
	const aliqTexto = String(b.aliquota ?? '').trim().replace(',', '.');
	const aliquota = aliqTexto === '' ? null : Number(aliqTexto);
	if (aliquota !== null && (!Number.isFinite(aliquota) || aliquota < 0 || aliquota > 100)) erros.push('Alíquota: informe um percentual de 0 a 100.');
	const descricao = paraLatin1(b.descricao).trim();
	if (!descricao) erros.push('Informe a descrição.');
	else if (descricao.length > 5000) erros.push('Descrição: até 5000 caracteres.');

	// Repetido só quando NCM, EX e descrição são iguais (o mesmo NCM tem vários Ex-tarifários com descrições diferentes)
	if (!erros.length) {
		const [dup] = await consultar(`
			SELECT ID AS codigo FROM ${PR()}.camex
			 WHERE CODIGO_NCM = :ncm AND EX = :ex AND LOWER(TRIM(DESCRICAO)) = LOWER(:descricao) AND ID <> :codigo LIMIT 1`,
		{ ncm: Number(digitos), ex, descricao, codigo: codigoAtual || 0 });
		if (dup) erros.push(`Já existe o item ${ncmFormatado(digitos)}${ex ? ` EX ${ex}` : ''} com esta descrição (código ${dup.codigo}).`);
	}
	return {
		erros,
		colunas: { CODIGO_NCM: Number(digitos) || 0, EX: Number.isInteger(ex) ? ex : 0, ALIQUOTA: aliquota === null ? null : Math.round(aliquota * 100) / 100, DESCRICAO: descricao },
	};
}

const TIPO_TEXTO = (t) => filtrosCamex.TIPOS[t === 'M' ? 'M' : 'S'];
const aliquotaTexto = (v) => (v === null || v === undefined || v === '' ? '' : `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);

function paraLog(c) {
	return { ncm: ncmFormatado(String(c.ncm).replace(/\D/g, '')), ex: String(Number(c.ex) || 0), aliquota: aliquotaTexto(c.aliquota), descricao: c.descricao || '', tipo: TIPO_TEXTO(c.tipo) };
}
const colunasParaLog = (c, tipo) => paraLog({ ncm: String(c.CODIGO_NCM).padStart(8, '0'), ex: c.EX, aliquota: c.ALIQUOTA, descricao: c.DESCRICAO, tipo });

function responderErros(res, erros) {
	// Texto simples (a tela lista os itens de `erros`)
	return res.status(422).json({ message: erros.join(' '), erros });
}

/** POST /camex (473.02). O item incluído pela tela fica com a origem "Manual" (TIPO = 'M'), como no desktop. */
module.exports.create = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.novo.codigo, req.userId))) return semPermissao(res, 'incluir itens na tabela Camex', PERMISSAO.novo);
		const { erros, colunas } = await montar(req.body, 0);
		if (erros.length) return responderErros(res, erros);
		const gravar = { ...colunas, TIPO: 'M' };
		const nomes = Object.keys(gravar);
		const [codigo] = await db_principal.query(
			`INSERT INTO ${PR()}.camex (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`,
			{ replacements: gravar, type: QueryTypes.INSERT });
		const ncm = ncmFormatado(String(colunas.CODIGO_NCM).padStart(8, '0'));
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: colunasParaLog(colunas, 'M'), descricao: `${ncm} - ${colunas.DESCRICAO.slice(0, 60)}` });
		res.status(201).json({ message: `Item ${ncm} incluído na tabela Camex.`, codigo: helper.verificarCodificarPk(codigo) });
	} catch (erro) {
		console.error('Erro ao incluir item na tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao incluir o item na tabela Camex. Nada foi gravado.' });
	}
};

/** PUT /camex/:id (473.03). A origem do registro (manual ou script) é mantida. */
module.exports.update = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar.codigo, req.userId))) return semPermissao(res, 'alterar itens da tabela Camex', PERMISSAO.alterar);
		const ids = idsDaUrl(req.params.id).slice(0, 1);
		const [atual] = await lerItens(ids);
		if (!atual) return res.status(404).json({ message: 'Item da tabela Camex não encontrado.' });
		const { erros, colunas } = await montar(req.body, ids[0]);
		if (erros.length) return responderErros(res, erros);
		await db_principal.query(
			`UPDATE ${PR()}.camex SET ${Object.keys(colunas).map((n) => `${n} = :${n}`).join(', ')} WHERE ID = :codigo`,
			{ replacements: { ...colunas, codigo: ids[0] } });
		const ncm = ncmFormatado(String(colunas.CODIGO_NCM).padStart(8, '0'));
		await auditoria.registrar(req, {
			...LOG, registroId: ids[0], acao: 'A', antes: paraLog(atual), depois: colunasParaLog(colunas, atual.tipo),
			descricao: `${ncm} - ${colunas.DESCRICAO.slice(0, 60)}`,
		});
		res.json({ message: `Item ${ncm} da tabela Camex alterado.`, codigo: atual.codigo });
	} catch (erro) {
		console.error('Erro ao alterar item da tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao alterar o item da tabela Camex. Nada foi gravado.' });
	}
};

/** DELETE /camex/:ids (473.04). Nenhuma tabela depende da camex: a exclusão é sempre feita (com log de cada item). */
module.exports.delete = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.excluir.codigo, req.userId))) return semPermissao(res, 'excluir itens da tabela Camex', PERMISSAO.excluir);
		const itens = await lerItens(idsDaUrl(req.params.id));
		if (!itens.length) return res.status(404).json({ message: 'Item da tabela Camex não encontrado.' });
		const codigos = itens.map((i) => Number(helper.verificarDecodificarPk(i.codigo)));
		const efeito = await efeitoExclusao(codigos);
		await db_principal.query(`DELETE FROM ${PR()}.camex WHERE ID IN (:codigos)`, { replacements: { codigos } });
		for (const i of itens) {
			await auditoria.registrar(req, { ...LOG, registroId: i.codigo, acao: 'E', antes: paraLog(i), descricao: `${i.ncm} - ${i.descricao.slice(0, 60)}` });
		}
		res.json({ message: `${codigos.length} item(ns) excluído(s) da tabela Camex.`, ...efeito });
	} catch (erro) {
		console.error('Erro ao excluir item da tabela Camex:', erro);
		res.status(500).json({ message: 'Erro ao excluir da tabela Camex. Nada foi excluído.' });
	}
};
