const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');
const rf = require('../regras_filiais');

/*
 * Leituras das regras de CFOP: listagem com o resumo de cada parte, a regra completa (com o nome de cada item das
 * listas e as transações que a usam), as buscas das listas da tela e o código da regra nova. A estrutura das tabelas
 * é a mesma nos 116 bancos conferidos (sem colunas novas a tratar).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const CFOPS = ['CFOP01', 'CFOP02', 'CFOP03', 'CFOP04', 'CFOP05', 'CFOP06', 'CFOP07', 'CFOP08'];
const NOME_EMPRESA = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_REDUZ), ''), TRIM(${a}.NOME_FANTASIA))`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_DB_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
/** Banco sem principal.transacoes (há 2 assim): a consulta vale como vazia. */
async function semTabela(promessa, vazio) {
	try { return await promessa; } catch (e) { if (TABELA_AUSENTE.includes(codigoDoErro(e))) return vazio; throw e; }
}
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

/*
 * Busca como a do desktop (CFOP, descrição e código), mais o texto da aplicação e o CFOP de 4 dígitos: "5102" ou
 * "5.102" acha a regra de saída 102 que gera esse CFOP (estadual, ou "indiferente").
 */
function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	if (['E', 'S'].includes(String(q.ent_sai || '').toUpperCase())) { where.push('r.ENT_SAI = :entSai'); repl.entSai = String(q.ent_sai).toUpperCase(); }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`r.DESCRICAO LIKE :t${i}`, `r.APLICACAO LIKE :t${i}`, `r.CFOP LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		const completo = p.match(/^([1235-7])\.?(\d{3})$/);
		if (completo) {
			const [, digito, sufixo] = completo;
			const entSai = Number(digito) < 5 ? 'E' : 'S';
			const dominio = ({ 1: 'E', 2: 'I', 3: 'N' })[Number(digito) < 5 ? Number(digito) : Number(digito) - 4];
			Object.assign(repl, { [`cs${i}`]: sufixo, [`ce${i}`]: entSai, [`cd${i}`]: dominio });
			ou.push(`(r.CFOP = :cs${i} AND r.ENT_SAI = :ce${i} AND r.DOMINIO IN ('*', :cd${i}))`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && pedida.campo === 'prioridade') return direcao === 'ASC' ? cat.ORDEM_DESKTOP : `${cat.PRIORIDADE_PRODUTO} DESC, ${cat.PRIORIDADE_SERVICO} DESC, r.CFOP`;
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return cat.ORDEM_DESKTOP;
}

/** Textos da regra usados na grid, na prévia, na exportação e no log. `qtd` = { prod, serv, trans }. */
function textos(c, qtd = {}) {
	const atividade = (a) => (a && a !== '*' ? t.ATIVIDADES[a] : '');
	const condicoesTexto = [
		c.DOMINIO && c.DOMINIO !== '*' && t.DOMINIOS[c.DOMINIO].toLowerCase(),
		c.SUBST_TRIBUT && c.SUBST_TRIBUT !== '*' && (c.SUBST_TRIBUT === 'S' ? 'com ST' : 'sem ST'),
		c.CONTRIB && c.CONTRIB !== '*' && (c.CONTRIB === 'S' ? 'contribuinte' : 'não contribuinte'),
		c.SUFR_DEST && c.SUFR_DEST !== '*' && (c.SUFR_DEST === 'S' ? 'com SUFRAMA' : 'sem SUFRAMA'),
		atividade(c.ATIV_EMIT) && `emitente: ${atividade(c.ATIV_EMIT).toLowerCase()}`,
		atividade(c.ATIV_DEST) && `destinatário: ${atividade(c.ATIV_DEST).toLowerCase()}`,
	].filter(Boolean);
	const produtos = { E: `${plural(qtd.prod || 0, 'item', 'itens')} em ${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || 'produtos').toLowerCase()}`, C: 'Condicional', G: 'Todos', N: 'Não se aplica' };
	const servicos = { E: `${plural(qtd.serv || 0, 'item', 'itens')} em ${(t.LISTAS_SERVICO[c.SUBAPLIC_SERV] || 'serviços').toLowerCase()}`, G: 'Todos', N: 'Não se aplica' };
	const gerados = regras.cfopsGerados(c.ENT_SAI, c.DOMINIO, String(c.CFOP || '').trim());
	return {
		cfop: { sufixo: String(c.CFOP || '').trim(), ent_sai: c.ENT_SAI, rotulo: t.ENT_SAI[c.ENT_SAI] || '', gerados: gerados.map((g) => g.cfop) },
		condicoes: condicoesTexto.join(' · ') || 'Indiferentes',
		produtos: { tipo: c.APLIC_PROD, texto: produtos[c.APLIC_PROD] || 'Não se aplica' },
		servicos: { tipo: c.APLIC_SERV, texto: servicos[c.APLIC_SERV] || 'Não se aplica' },
		transacoes: { tipo: qtd.trans ? 'E' : 'N', texto: qtd.trans ? plural(qtd.trans, 'transação', 'transações') : 'Nenhuma' },
		situacao: { ativo: c.ATIVO === 'S', texto: c.ATIVO === 'S' ? 'Ativa' : 'Inativa', inventario: c.CONSID_INVENT === 'S' },
		emitente: atividade(c.ATIV_EMIT) || 'Indiferente',
		destinatario: [c.CONTRIB && c.CONTRIB !== '*' && (c.CONTRIB === 'S' ? 'contribuinte' : 'não contribuinte'),
			c.SUFR_DEST && c.SUFR_DEST !== '*' && (c.SUFR_DEST === 'S' ? 'com SUFRAMA' : 'sem SUFRAMA'), atividade(c.ATIV_DEST)].filter(Boolean).join(', ') || 'Indiferente',
	};
}

/** Transações que listam as regras: Map código da regra → [{ filial, codigo, nome, ent_sai }]. */
async function transacoesDas(codigos, tr = null) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await semTabela(b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome, LEFT(ENT_SAI, 1) AS ent_sai, ${CFOPS.join(', ')}
		FROM ${PRI()}.transacoes WHERE ${CFOPS.map((c) => `${c} IN (:codigos)`).join(' OR ')} ORDER BY FILIAL, CODIGO`, { codigos }, tr), []);
	for (const l of linhas) {
		const regrasDaLinha = new Set(CFOPS.map((c) => Number(l[c])).filter((n) => codigos.includes(n)));
		for (const r of regrasDaLinha) {
			const lista = mapa.get(r) || [];
			lista.push({ filial: Number(l.filial), codigo: Number(l.codigo), nome: l.nome || '', ent_sai: l.ent_sai || '' });
			mapa.set(r, lista);
		}
	}
	return mapa;
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.regras_cfop r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.CODIGO, r.CFOP, r.DESCRICAO, r.ENT_SAI, r.SUBST_TRIBUT, r.DOMINIO, r.ATIV_EMIT, r.ATIV_DEST, r.CONTRIB, r.SUFR_DEST,
			r.APLIC_PROD, r.SUBAPLIC_PROD, r.APLIC_SERV, r.SUBAPLIC_SERV, r.CONSID_INVENT, r.ATIVO, ${cat.PRIORIDADE_PRODUTO} AS prioridade
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.regras_cfop r
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.CODIGO));
	const qtds = ids.length ? await b.consultar(`SELECT REGRA AS regra, PROD_SERV AS tipo, COUNT(*) AS qtd FROM ${PUB()}.itens_regra_cfop WHERE REGRA IN (:ids) GROUP BY REGRA, PROD_SERV`, { ids }) : [];
	const usos = await transacoesDas(ids);
	const data = linhas.map((l) => {
		const id = Number(l.CODIGO);
		const q2 = (tipo) => qtds.filter((x) => Number(x.regra) === id && x.tipo === tipo).reduce((s, x) => s + Number(x.qtd), 0);
		const tx = textos(l, { prod: q2('P'), serv: q2('S'), trans: (usos.get(id) || []).length });
		return {
			codigo: id, descricao: l.DESCRICAO, prioridade: Number(l.prioridade), prioridade_servico: regras.prioridadeServico(l),
			cfop: tx.cfop, condicoes: tx.condicoes, produtos: tx.produtos, servicos: tx.servicos, transacoes: tx.transacoes, situacao: tx.situacao,
			texto_emitente: tx.emitente, texto_destinatario: tx.destinatario,
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista (P produto, C classificação fiscal, G grupo de produtos, S serviço, GS grupo de
 * serviços) e o fornecedor da condicional (F). Todos do banco público, como no desktop.
 */
const FONTES = () => ({
	P: { de: `${PUB()}.cad_prod x`, cod: 'x.CODIGO', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'] },
	C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
	G: { de: `${PUB()}.cad_pgru x`, cod: 'x.CODIGO', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	S: { de: `${PUB()}.cad_serv x LEFT JOIN ${PUB()}.cad_sgru g ON g.CODIGO = x.GRUPO`, cod: 'x.CODIGO', nome: 'TRIM(x.APLICACAO)', detalhe: "NULLIF(TRIM(g.NOME), '')", texto: ['x.APLICACAO', 'g.NOME'] },
	GS: { de: `${PUB()}.cad_sgru x`, cod: 'x.CODIGO', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	F: {
		de: `${PUB()}.cad_forn x`, cod: 'x.CODIGO', nome: "COALESCE(NULLIF(TRIM(x.RAZAO_SOCIAL), ''), TRIM(x.NOME_FANTASIA))", detalhe: "NULLIF(TRIM(x.NOME_FANTASIA), '')",
		texto: ['x.RAZAO_SOCIAL', 'x.NOME_FANTASIA', 'x.CNPJ'],
	},
});
// Lista da regra → fonte dos nomes
const fonteDaLista = (prodServ, lista) => (prodServ === 'S' ? (lista === 'G' ? 'GS' : 'S') : lista);
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma fonte: Map código → { nome, detalhe }. */
async function nomes(fonte, codigos, tr = null) {
	const f = FONTES()[fonte];
	if (!codigos.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(codigos)] }, tr);
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista ou escolher o fornecedor: texto (palavras; número também no código), paginada. */
async function buscar(fonte, q = {}) {
	const f = FONTES()[fonte];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Regra gravada: colunas + itens. null se não existe. `travar` = FOR UPDATE (alteração). */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PUB()}.regras_cfop WHERE CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, tr);
	if (!c) return null;
	const itens = await b.consultar(`SELECT PROD_SERV AS tipo, COD_ITEM AS codigo FROM ${PUB()}.itens_regra_cfop WHERE REGRA = :codigo ORDER BY PROD_SERV, CODIGO`, { codigo: c.CODIGO }, tr);
	return { colunas: { ...c, CFOP: String(c.CFOP || '').trim() }, itens: itens.map((x) => ({ tipo: x.tipo, codigo: Number(x.codigo) })) };
}

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item e as transações que a usam (com `filiais`, as de empresas não liberadas viram quantidade). */
async function ler(codigo, tr = null, { filiais = null } = {}) {
	const g = await bruta(codigo, tr);
	if (!g) return null;
	const c = g.colunas;
	const comNomes = async (prodServ, lista) => {
		const proprios = g.itens.filter((x) => x.tipo === prodServ).map((x) => x.codigo);
		const mapa = await nomes(fonteDaLista(prodServ, lista), proprios, tr);
		return proprios.map((cod) => {
			const n = mapa.get(cod);
			return { codigo: cod, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
		});
	};
	const listaProd = t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] ? c.SUBAPLIC_PROD : 'P';
	const listaServ = t.LISTAS_SERVICO[c.SUBAPLIC_SERV] ? c.SUBAPLIC_SERV : 'S';
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		fornecedor: Number(c.FORNECEDOR) || 0, tipos: t.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) FROM ${PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal, f: condicional.fornecedor }, tr);
		condicional.nomes = n;
	}
	const itensProd = c.APLIC_PROD === 'E' ? await comNomes('P', listaProd) : [];
	const itensServ = c.APLIC_SERV === 'E' ? await comNomes('S', listaServ) : [];
	const usos = (await transacoesDas([Number(c.CODIGO)], tr)).get(Number(c.CODIGO)) || [];
	const { liberadas: visiveis, ocultas } = rf.separar(usos, filiais, (x) => x.filial);
	const tx = textos(c, { prod: itensProd.length, serv: itensServ.length, trans: usos.length });
	return {
		codigo: Number(c.CODIGO), cfop: c.CFOP, descricao: c.DESCRICAO || '', aplicacao: c.APLICACAO || '', ent_sai: c.ENT_SAI,
		ativo: c.ATIVO === 'S' ? 'S' : 'N', inventario: c.CONSID_INVENT === 'N' ? 'N' : 'S',
		prioridade: regras.prioridadeProduto(c), prioridade_servico: regras.prioridadeServico(c),
		operacao: { substituicao: c.SUBST_TRIBUT, dominio: c.DOMINIO },
		emitente: { atividade: c.ATIV_EMIT },
		destinatario: { atividade: c.ATIV_DEST, contribuinte: c.CONTRIB, suframa: c.SUFR_DEST },
		produtos: { tipo: c.APLIC_PROD, lista: listaProd, itens: itensProd, condicional },
		servicos: { tipo: c.APLIC_SERV, lista: listaServ, itens: itensServ },
		transacoes: visiveis,
		transacoes_ocultas: ocultas.length,
		// Transações de outro sentido nunca escolhem esta regra (o cálculo filtra pelo ENT_SAI da transação)
		transacoes_outro_sentido: usos.filter((x) => x.ent_sai && x.ent_sai !== c.ENT_SAI).length,
		textos: tx,
	};
}

/**
 * Código da regra nova: acima da maior regra e de qualquer código que as transações já listem. O MySQL (5.x) volta o
 * AUTO_INCREMENT para o maior código + 1 ao reiniciar, e o desktop excluía regras sem olhar as transações (há 21
 * códigos de regras excluídas ainda nas transações): a regra nova "entraria" nessas transações sem ninguém escolher.
 * O FOR UPDATE no MAX enfileira duas inclusões ao mesmo tempo.
 */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(CODIGO), 0) AS maior FROM ${PUB()}.regras_cfop FOR UPDATE`, {}, tr);
	const [u] = await semTabela(b.consultar(`SELECT GREATEST(${CFOPS.map((c) => `COALESCE(MAX(${c}), 0)`).join(', ')}) AS maior FROM ${PRI()}.transacoes`, {}, tr), [{ maior: 0 }]);
	return Math.max(Number(r.maior) || 0, Number(u.maior) || 0) + 1;
}

module.exports = { LIMITE_LISTA, condicoes, listar, textos, transacoesDas, nomes, buscar, bruta, ler, proximoCodigo, fonteDaLista, FONTES };
