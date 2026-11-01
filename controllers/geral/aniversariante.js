const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('./aniversariante_filtros');

/*
 * Clientes > Aniversariantes (no desktop: Utilitários > Aniversariantes, ANIVERSARIANTES.pas).
 * Junta o próprio cliente (pessoa física: nascimento; jurídica: fundação), os contatos ativos e os sócios, cada um
 * com a sua data, e lista os aniversários de um período (dia/mês), inclusive o que vira o ano, na ordem dos
 * próximos aniversários a partir do início do período. Diferente do desktop: o cliente não some por ter contatos,
 * o contato inativo não entra, a data vazia (1899-12-30) não vira aniversário e o "comprou após" (filtro avançado
 * "Última nota fiscal") e o "tem orçamento no status" só olham as empresas liberadas para o usuário.
 *
 * Permissões (Aba Venda e Faturamento > Utilitários > 070 - Aniversariantes): 070.01 para acessar; quem não tem a
 * 070.02 (Alterar vendedor) nem a 001.18 (Ver clientes de outros vendedores) vê só a própria carteira.
 */

const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Utilitários &gt; 070 - Aniversariantes';
const DATA_VALIDA = "> '1900-01-01'";

// Aniversariantes: cliente, contatos ativos e sócios, cada um com a sua data (apelido "a")
const BASE = `(
	SELECT 'C' origem, c0.CODIGO cliente, 0 seq, TRIM(c0.NOME) nome, '' detalhe, c0.DATA_NASC data_nasc,
	       TRIM(c0.CELULAR) celular, TRIM(c0.TELEFONE_COM) telefone, TRIM(c0.TELEFONE_RES) telefone2, TRIM(c0.EMAIL) email
	  FROM cad_clie c0 WHERE c0.DATA_NASC ${DATA_VALIDA}
	UNION ALL
	SELECT 'T', ct.CLIENTE, ct.CODIGO, TRIM(ct.NOME), TRIM(ct.SETOR), ct.DATA_NASC,
	       TRIM(ct.CELULAR), TRIM(ct.TELEFONE), '', TRIM(ct.EMAIL)
	  FROM cli_cont ct WHERE ct.DATA_NASC ${DATA_VALIDA} AND COALESCE(ct.ATIVO, 'S') <> 'N'
	UNION ALL
	SELECT 'S', so.CLIENTE, so.CODIGO, TRIM(so.SOCIO), '', so.DATA_NASC, '', '', '', ''
	  FROM cli_socios so WHERE so.DATA_NASC ${DATA_VALIDA}
) a
JOIN cad_clie c ON c.CODIGO = a.cliente
LEFT JOIN cad_vend v ON v.CODIGO = c.VENDEDOR AND c.VENDEDOR > 0`;

function semPermissao(res) {
	return res.status(403).json({
		message: `Você não tem permissão para acessar a consulta de aniversariantes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Acessar (070.01)</small>`,
	});
}

const dataIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
const mesDia = (iso) => Number(iso.slice(5, 7)) * 100 + Number(iso.slice(8, 10));
const bissexto = (ano) => (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;

/*
 * Período em dia/mês. `de`/`ate` (AAAA-MM-DD; o ano diz se o período vira o ano), sem eles = hoje; `todos=1` = o
 * ano inteiro, a partir de hoje. Devolve a expressão do dia/mês (29/02 vira 28/02 quando o ano não é bissexto),
 * o início, o fim (null = sem limite) e o ano do início (para a idade que a pessoa faz no aniversário).
 */
function periodo(q) {
	const hoje = filtros.hojeSP();
	let de = dataIso(q.de) ? q.de : hoje;
	let ate = dataIso(q.ate) ? q.ate : de;
	if (de > ate) [de, ate] = [ate, de];
	const dias = Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);
	const todos = q.todos === '1' || dias >= 365;
	if (todos) de = hoje;
	const ini = mesDia(de);
	const anoIni = Number(de.slice(0, 4));
	// Ano em que cai o fevereiro do período
	const anoFevereiro = ini <= 229 ? anoIni : anoIni + 1;
	const md = `IF(MONTH(a.data_nasc) = 2 AND DAY(a.data_nasc) = 29 AND ${bissexto(anoFevereiro) ? 0 : 1}, 228, MONTH(a.data_nasc) * 100 + DAY(a.data_nasc))`;
	return { hoje, md, ini, fim: todos ? null : mesDia(ate), anoIni, de, ate: todos ? null : ate };
}

/** GET /aniversariante/filtros — catálogo do filtro avançado. */
module.exports.filtros = async (req, res) => {
	if (!await helper.verificarPermissao('070.01', req.userId)) return semPermissao(res);
	return filtros.catalogo(req, res);
};

/**
 * GET /aniversariante — ?de=&ate=|todos=1, texto, origem (C,T,S), pessoa (F padrão | J | todas), ativo (S padrão |
 * N | vazio), vendedor_id (0 = sem vendedor), avancado, somente_total=1, colunas, ordem, offset, limit (-1 = todos).
 */
module.exports.index = async function (req, res) {
	try {
		if (!await helper.verificarPermissao('070.01', req.userId)) return semPermissao(res);
		const q = req.query;
		const ctx = await filtros.contexto(req);
		const veOutros = await filtros.veOutrosVendedores(req);
		const p = periodo(q);
		const where = ['1 = 1'];
		const repl = {};

		// Período (dia/mês), com a virada do ano
		if (p.fim !== null) {
			where.push(p.ini <= p.fim ? `${p.md} BETWEEN ${p.ini} AND ${p.fim}` : `(${p.md} >= ${p.ini} OR ${p.md} <= ${p.fim})`);
		}

		const origens = String(q.origem || '').split(',').map((o) => o.trim().toUpperCase()).filter((o) => filtros.ORIGENS[o]);
		if (origens.length) where.push(`a.origem IN (${origens.map((o) => `'${o}'`).join(',')})`);

		// Pessoa: os contatos e os sócios são pessoas físicas; a pessoa jurídica (fundação) só entra quando pedida
		const pessoa = q.pessoa === undefined ? 'F' : String(q.pessoa);
		if (pessoa === 'F') where.push("(a.origem <> 'C' OR c.FIS_JUR <> 'J')");
		if (pessoa === 'J') where.push("(a.origem = 'C' AND c.FIS_JUR = 'J')");

		const ativo = q.ativo === undefined ? 'S' : String(q.ativo);
		if (ativo === 'S') where.push("c.ATIVO = 'S'");
		if (ativo === 'N') where.push("c.ATIVO = 'N'");

		// Carteira: sem 070.02 nem 001.18 só os clientes do próprio usuário
		if (!veOutros) {
			where.push('c.VENDEDOR = :usuario');
			repl.usuario = Number(req.userId) || 0;
		} else if (q.vendedor_id !== undefined && String(q.vendedor_id) !== '') {
			where.push('c.VENDEDOR = :vendedor');
			repl.vendedor = Number(helper.verificarDecodificarPk(q.vendedor_id)) || 0;
		}

		const texto = String(q.texto || '').trim().slice(0, 100);
		if (texto) {
			const like = `%${texto.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
			const busca = ['a.nome LIKE :texto', 'c.NOME LIKE :texto', 'c.APELIDO LIKE :texto', 'c.CIDADE LIKE :texto', 'a.email LIKE :texto'];
			repl.texto = like;
			if (/^\d+$/.test(texto)) {
				busca.push('c.CODIGO = :codigo');
				repl.codigo = Number(helper.verificarDecodificarPk(texto)) || 0;
			}
			const numeros = texto.replace(/\D/g, '');
			if (numeros.length >= 4 && numeros.length === texto.replace(/[\s().-]/g, '').length) {
				busca.push("REPLACE(REPLACE(REPLACE(REPLACE(a.celular, '(', ''), ')', ''), '-', ''), ' ', '') LIKE :fone");
				repl.fone = `%${numeros}%`;
			}
			where.push(`(${busca.join(' OR ')})`);
		}

		// Filtro avançado (JSON, catálogo em ./aniversariante_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtros.campos(ctx), { permitido: await filtros.permitido(req) });
				if (compilado.sql) {
					where.push(compilado.sql);
					Object.assign(repl, compilado.repl);
				}
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		const condicao = where.join(' AND ');
		const total = Number((await publico.query(`SELECT COUNT(*) total FROM ${BASE} WHERE ${condicao}`, { replacements: repl, type: QueryTypes.SELECT }))[0].total) || 0;
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não vêm na consulta base (devolvidas como col_<chave>)
		const catalogo = filtros.colunas(ctx);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];

		const proximos = `IF(${p.md} >= ${p.ini}, 0, 1)`;
		const ORDENACOES = {
			aniversario: (d) => `${proximos} ${d}, ${p.md} ${d}, a.nome`,
			nome: (d) => `a.nome ${d}`,
			origem: (d) => `a.origem ${d}, ${proximos}, ${p.md}`,
			idade: (d) => `idade ${d}, a.nome`,
			cidade: (d) => `c.CIDADE ${d}, c.ESTADO ${d}, a.nome`,
			vendedor: (d) => `vendedor_nome ${d}, a.nome`,
			data_nasc: (d) => `a.data_nasc ${d}`,
			cliente: (d) => `c.CODIGO ${d}, a.origem, a.seq`,
			ativo: (d) => `c.ATIVO ${d}, a.nome`,
		};
		let ordem = ORDENACOES.aniversario('ASC');
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = ORDENACOES[pedida.campo](direcao);
			else if (pedida && extras.includes(pedida.campo)) ordem = `\`col_${pedida.campo}\` ${direcao}, a.nome`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 5000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';

		const linhas = await publico.query(`
			SELECT a.origem, a.cliente cliente_codigo, a.seq, a.nome, a.detalhe,
			       DATE_FORMAT(a.data_nasc, '%Y-%m-%d') data_nasc, DATE_FORMAT(a.data_nasc, '%d/%m') dia_mes,
			       IF(${p.md} = ${mesDia(p.hoje)}, 'S', 'N') hoje,
			       TIMESTAMPDIFF(YEAR, a.data_nasc, '${p.hoje}') idade,
			       IF(${p.md} >= ${p.ini}, ${p.anoIni}, ${p.anoIni + 1}) - YEAR(a.data_nasc) faz,
			       IF(a.origem = 'C' AND c.FIS_JUR = 'J', 'S', 'N') fundacao,
			       a.celular, a.telefone, a.telefone2, a.email,
			       TRIM(c.NOME) cliente_nome, TRIM(c.APELIDO) cliente_apelido, c.FIS_JUR tipo,
			       TRIM(c.CIDADE) cidade, TRIM(c.ESTADO) estado, c.ATIVO ativo, IF(c.BLOQUEADO = 'S', 'S', 'N') bloqueado,
			       c.VENDEDOR vendedor_id, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome
			       ${colunasGrid.selectExtra(catalogo, extras)}
			  FROM ${BASE}
			 WHERE ${condicao}
			 ORDER BY ${ordem}${pagina}`, { replacements: repl, type: QueryTypes.SELECT });

		const data = linhas.map((r) => {
			const cliente = helper.verificarCodificarPk(r.cliente_codigo);
			return {
				...r,
				id: `${cliente}-${r.origem}${r.seq}`,
				cliente_codigo: cliente,
				vendedor_id: r.vendedor_id ? helper.verificarCodificarPk(r.vendedor_id) : 0,
				idade: r.idade === null ? null : Number(r.idade),
				faz: r.faz === null ? null : Number(r.faz),
			};
		});
		res.json({ total, carteira: !veOutros, periodo: { de: p.de, ate: p.ate }, data });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao consultar os aniversariantes.' });
	}
};
