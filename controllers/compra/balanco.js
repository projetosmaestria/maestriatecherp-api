const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const unidades = require('../../services/estoque/unidades');
const servico = require('../../services/estoque/balanco_inventario');
const { ErroEstoque } = require('../../services/estoque/erro');
const filtros = require('./balanco_filtros');

/*
 * Compra e Estoque > Estoque > Balanços (desktop VENDAS/BALANCOS.pas, u_cadastroBalanco.pas, Digit.pas e os relatórios
 * 091–095). Regras no serviço (services/estoque/balanco_inventario.js); aqui ficam permissões, visibilidade por empresa,
 * validação da entrada, auditoria e as consultas das telas e dos relatórios.
 *
 *   GET    /balanco                         listagem (088.01): texto, setor, situacao, data_inicial, data_final, avancado,
 *                                           colunas, ordem, offset, limit (-1 = todos), somente_total=1
 *   GET    /balanco/filtros                 catálogo do filtro avançado (088.01)
 *   GET    /balanco/opcoes                  setores permitidos, grupos, subgrupos, marcas e colaboradores (088.01)
 *   POST   /balanco/previa                  prévia da abertura: { setor, grupo, subgrupo, marca, produtos } (088.02)
 *   POST   /balanco                         abrir (088.02): { setor, grupo, subgrupo, marca, produtos, previsao_data,
 *                                           previsao_hora, colaboradores, observacao }
 *   GET    /balanco/relatorio/faltantes     produtos do setor sem balanço no período (088.05): setor, data_inicial, data_final
 *   GET    /balanco/:id                     resumo (088.01) — também /:id/resumo
 *   PUT    /balanco/:id                     previsão e colaboradores do balanço aberto (088.02)
 *   GET    /balanco/:id/itens               itens com contagem, recontagem, saldo e diferença (088.01, 089.01 ou 090.01)
 *   GET    /balanco/:id/produto?busca=      produto para a contagem: código, código de barras, referência ou descrição
 *   POST   /balanco/:id/contagem            lançar (089.01 contagem / 090.01 recontagem): { produto, etapa, modo,
 *                                           quantidade, unidade (id), lotes, incluir }
 *   DELETE /balanco/:id/contagem/:produto   zerar a contagem (?etapa=recontagem) do produto
 *   POST   /balanco/:id/divergencias        { produtos, usar: 'contagem' | 'recontagem' } (090.01)
 *   POST   /balanco/:id/importar            { etapa, modo, linhas: [{ codigo, quantidade }], gravar } (089.01 / 090.01)
 *   GET    /balanco/:id/encerramento        prévia do encerramento (088.03)
 *   POST   /balanco/:id/encerrar            { aceitar_divergencias } (088.03)
 *   POST   /balanco/:id/estornar            { motivo } (088.04)
 *   DELETE /balanco/:id                     excluir balanço aberto (088.04)
 *   GET    /balanco/:id/relatorio?tipo=     contagem (091.01), branco (088.05), acompanhamento (088.05), final (094.01), diferenca (095.01),
 *                                           pedidos (088.05), lotes (088.05)
 */

const PERMISSAO = {
	CONSULTAR: '088.01', NOVO: '088.02', ENCERRAR: '088.03', CANCELAR: '088.04', RELATORIOS: '088.05',
	CONTAGEM: '089.01', RECONTAGEM: '090.01', FORMULARIO: '091.01', FINAL: '094.01', DIFERENCA: '095.01',
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Balanço &gt; ';
const NOMES = {
	'088.01': '088 - Balanços &gt; Consultar', '088.02': '088 - Balanços &gt; Novo', '088.03': '088 - Balanços &gt; Encerrar',
	'088.04': '088 - Balanços &gt; Cancelar', '088.05': '088 - Balanços &gt; Relatórios', '089.01': '089 - Contagem &gt; Acessar',
	'090.01': '090 - Recontagem &gt; Acessar', '091.01': 'Relatórios &gt; 091 - Formulário de contagem &gt; Acessar',
	'094.01': 'Relatórios &gt; 094 - Relatório final de balanço &gt; Acessar', '095.01': 'Relatórios &gt; 095 - Diferença entre balanço (contagem) e estoque &gt; Acessar',
};

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const n7 = (v) => Math.round(numero(v) * 1e7) / 1e7;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const horaValida = (v) => (/^\d{2}:\d{2}(:\d{2})?$/.test(String(v || '')) ? (String(v).length === 5 ? `${v}:00` : String(v)) : '');
const pk = (v) => numero(helper.verificarDecodificarPk(v));
/** Número digitado ou da planilha: número passa direto; texto aceita "1.234,5" e "1,5" (o ponto com 3 dígitos depois é milhar). */
const numeroTexto = (v) => {
	if (typeof v === 'number') return v;
	const t = String(v ?? '').trim();
	if (!t) return NaN;
	return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/\.(?=\d{3}(\D|$))/g, ''));
};
const { ErroBalanco } = servico;

async function pode(req, codigo) {
	return !!(await helper.verificarPermissao(codigo, req.userId));
}

function negar(res, codigo, acao) {
	return res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${NOMES[codigo] || codigo}</small>`, permissao: codigo });
}

async function exigir(req, res, codigo, acao) {
	if (await pode(req, codigo)) return true;
	negar(res, codigo, acao);
	return false;
}

/** Exige uma das permissões (a primeira é a citada na mensagem). */
async function exigirAlguma(req, res, codigos, acao) {
	for (const c of codigos) if (await pode(req, c)) return true;
	negar(res, codigos[0], acao);
	return false;
}

function responderErro(res, e, contexto) {
	if (e instanceof ErroBalanco) return res.status(e.status).json({ message: e.message, ...e.extra });
	if (e instanceof ErroEstoque) return res.status(e.status).json({ message: e.message, problemas: e.problemas });
	if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
	console.error(`[balanco] ${contexto}:`, e);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

async function casasDaEmpresa(filial) {
	const [e] = await consultar(`SELECT DECIMAL_PROD_QTDE d FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: numero(filial) }).catch(() => []);
	return unidades.casasQuantidade({ empresa: e ? { decimal_prod_qtde: e.d } : null });
}

async function indiceSistema() {
	const [p] = await consultar(`SELECT INDICE FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	return numero(p && p.INDICE);
}

/* ------------------------------------------------------------------ setores e balanço visível */

async function setoresPermitidos(req) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	return consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s WHERE s.ATIVO = 'S'${cond} ORDER BY s.NOME`);
}

/** Balanço visível ao usuário (empresa do setor liberada) ou erro 404. */
async function balancoVisivel(req, id) {
	const codigo = pk(id);
	const cond = await filiais.condicao(req, 's.FILIAL');
	const [b] = await consultar(`SELECT b.CODIGO codigo FROM ${PRI()}.balancos b LEFT JOIN ${PRI()}.setores s ON s.CODIGO = b.SETOR WHERE b.CODIGO = :codigo${cond}`, { codigo });
	if (!b) throw new ErroBalanco(404, `Balanço ${codigo} não encontrado ou de uma empresa que você não pode consultar.`);
	return codigo;
}

/* ------------------------------------------------------------------ listagem */

const FROM = () => `FROM ${PRI()}.balancos b
	LEFT JOIN ${PRI()}.setores s ON s.CODIGO = b.SETOR
	LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = b.GRUPO
	LEFT JOIN ${PUB()}.subgrupos sg ON sg.CODIGO = b.SUBGRUPO AND sg.COD_GRUPO = b.GRUPO
	LEFT JOIN ${PUB()}.cad_pmar mm ON mm.CODIGO = b.MARCA
	LEFT JOIN ${filtros.TOTAIS()} t ON t.BALANCO = b.CODIGO`;

async function condicoes(req, q, permitido) {
	const where = ['1 = 1'];
	const repl = {};
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`s.NOME LIKE :t${i}`, `g.NOME LIKE :t${i}`, `sg.DESCRICAO LIKE :t${i}`, `mm.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`b.CODIGO = :n${i}`, `EXISTS (SELECT 1 FROM ${PRI()}.itens_balanco ib WHERE ib.BALANCO = b.CODIGO AND ib.PRODUTO = :n${i})`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (numero(q.setor)) { where.push('b.SETOR = :setor'); repl.setor = numero(q.setor); }
	if (filtros.SITUACOES[q.situacao]) { where.push('b.SITUACAO = :situacao'); repl.situacao = q.situacao; }
	if (dataIso(q.data_inicial)) { where.push('b.DATA_ABERT >= :data_inicial'); repl.data_inicial = q.data_inicial; }
	if (dataIso(q.data_final)) { where.push('b.DATA_ABERT <= :data_final'); repl.data_final = q.data_final; }
	if (q.codigos) {
		const lista = String(q.codigos).split(',').map(numero).filter(Boolean).slice(0, 1000);
		if (lista.length) { where.push('b.CODIGO IN (:codigos)'); repl.codigos = lista; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND ') + await filiais.condicao(req, 's.FILIAL'), repl };
}

const ORDENACOES = {
	codigo: 'b.CODIGO {d}', setor: `${filtros.SQL.SETOR} {d}, b.CODIGO DESC`, abertura: 'b.DATA_ABERT {d}, b.HORA_ABERT {d}',
	encerramento: 'b.DATA_ENCER {d}, b.HORA_ENCER {d}', previsao: 'b.DATA_PREVISTA_ENCERRAMENTO {d}, b.CODIGO DESC',
	situacao: 'b.SITUACAO {d}, b.CODIGO DESC', percentual: `${filtros.SQL.PERCENTUAL} {d}, b.CODIGO DESC`, itens: 'IFNULL(t.itens, 0) {d}, b.CODIGO DESC',
	divergentes: 'IFNULL(t.divergentes, 0) {d}, b.CODIGO DESC', empresa: 's.FILIAL {d}, b.CODIGO DESC',
};

function ordemDaListagem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return ORDENACOES[pedida.campo].replace(/\{d\}/g, direcao);
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, b.CODIGO DESC`;
	} catch (e) { /* ordem inválida: a mais recente primeiro */ }
	return "b.SITUACAO = 'A' DESC, b.CODIGO DESC";
}

const COLUNAS_BASE = () => `b.CODIGO codigo, b.SITUACAO situacao, b.SETOR setor, ${filtros.SQL.SETOR} setor_nome, s.FILIAL filial,
	b.GRUPO grupo, TRIM(g.NOME) grupo_nome, b.SUBGRUPO subgrupo, TRIM(sg.DESCRICAO) subgrupo_nome, b.MARCA marca, TRIM(mm.DESCRICAO) marca_nome,
	${filtros.SQL.ABERTURA} abertura, ${filtros.SQL.ENCERRAMENTO} encerramento, ${filtros.SQL.PREVISAO} previsao, ${filtros.SQL.ALCANCE} alcance,
	IFNULL(t.itens, 0) itens, IFNULL(t.contados, 0) contados, IFNULL(t.recontados, 0) recontados, IFNULL(t.divergentes, 0) divergentes,
	${filtros.SQL.PERCENTUAL} percentual, IFNULL(t.lista, 0) produtos_escolhidos, NULLIF(b.LIG_ID_CORRETOR, 0) corretor`;

const formatar = (l) => ({
	...l, codigo: numero(l.codigo), itens: numero(l.itens), contados: numero(l.contados), recontados: numero(l.recontados),
	divergentes: numero(l.divergentes), percentual: numero(l.percentual), produtos_escolhidos: numero(l.produtos_escolhidos),
	situacao_texto: filtros.SITUACOES[l.situacao] || l.situacao, alcance: l.alcance || (numero(l.produtos_escolhidos) ? 'Produtos escolhidos' : 'Setor inteiro'),
});

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.CONSULTAR, 'consultar os balanços')) return;
		const q = req.query;
		const permitido = await filtros.permitido(req);
		const cond = await condicoes(req, q, permitido);
		const [contagem] = await consultar(`SELECT COUNT(*) total ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = numero(contagem.total);
		if (q.somente_total === '1') return res.json({ total });
		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : colunasGrid.colunasPadrao(catalogo, permitido);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${COLUNAS_BASE()}${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordemDaListagem(q, extras)} ${pagina}`, cond.repl);
		res.json({ total, data: linhas.map(formatar) });
	} catch (e) {
		responderErro(res, e, 'consultar os balanços');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

module.exports.opcoes = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.CONSULTAR, 'consultar os balanços')) return;
		const [setores, grupos, subgrupos, marcas, colaboradores] = await Promise.all([
			setoresPermitidos(req),
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUB()}.cad_pgru ORDER BY NOME`),
			consultar(`SELECT CODIGO codigo, COD_GRUPO grupo, TRIM(DESCRICAO) nome FROM ${PUB()}.subgrupos ORDER BY DESCRICAO`),
			consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) nome FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`),
			consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUB()}.cad_vend WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY 2`).catch(() => []),
		]);
		res.json({ setores, grupos, subgrupos, marcas, colaboradores });
	} catch (e) {
		responderErro(res, e, 'consultar as opções do balanço');
	}
};

/* ------------------------------------------------------------------ abertura */

/** Confere a entrada da abertura e devolve os filtros normalizados (ou a lista de problemas). */
async function filtrosDaAbertura(req, b) {
	const problemas = [];
	const setor = pk(b.setor);
	let s = null;
	if (!setor) problemas.push('Escolha o setor do balanço.');
	else {
		[s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, ATIVO ativo FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor });
		if (!s) problemas.push(`O setor ${setor} não existe.`);
		else if (s.ativo !== 'S') problemas.push(`O setor ${setor} - ${s.nome} está inativo.`);
		else if (!(await filiais.liberada(req, s.filial))) throw new ErroBalanco(403, `Você não tem acesso ao setor ${setor} - ${s.nome}: a empresa ${s.filial} não está liberada para você em Colaboradores &gt; Liberação de filial.`);
	}
	const produtos = [...new Set((Array.isArray(b.produtos) ? b.produtos : []).map(pk).filter(Boolean))];
	if (produtos.length > 5000) problemas.push('Escolha até 5.000 produtos (ou use grupo, subgrupo e marca).');
	const grupo = produtos.length ? 0 : pk(b.grupo);
	const subgrupo = produtos.length ? 0 : pk(b.subgrupo);
	const marca = produtos.length ? 0 : pk(b.marca);
	if (grupo) {
		const [g] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_pgru WHERE CODIGO = :grupo`, { grupo });
		if (!g) problemas.push(`O grupo ${grupo} não existe.`);
	}
	if (subgrupo) {
		if (!grupo) problemas.push('Para escolher o subgrupo, escolha também o grupo.');
		else {
			const [sg] = await consultar(`SELECT CODIGO FROM ${PUB()}.subgrupos WHERE CODIGO = :subgrupo AND COD_GRUPO = :grupo`, { subgrupo, grupo });
			if (!sg) problemas.push(`O subgrupo ${subgrupo} não é do grupo ${grupo}.`);
		}
	}
	if (marca) {
		const [m] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_pmar WHERE CODIGO = :marca`, { marca });
		if (!m) problemas.push(`A marca ${marca} não existe.`);
	}
	if (produtos.length) {
		const existem = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_prod WHERE CODIGO IN (:produtos)`, { produtos });
		const set = new Set(existem.map((x) => numero(x.CODIGO)));
		const faltam = produtos.filter((p) => !set.has(p));
		if (faltam.length) problemas.push(`Produtos que não existem: ${faltam.slice(0, 20).join(', ')}.`);
	}
	return { problemas, filtros: { setor, filial: s ? numero(s.filial) : 0, setorNome: s ? s.nome : '', grupo, subgrupo, marca, produtos } };
}

module.exports.previa = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.NOVO, 'abrir balanços')) return;
		const { problemas, filtros: f } = await filtrosDaAbertura(req, req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });
		const r = await principal.transaction((transaction) => servico.previaAbertura(f, { transaction }));
		res.json(r);
	} catch (e) {
		responderErro(res, e, 'calcular a prévia do balanço');
	}
};

const ROTULOS = {
	setor: 'Setor', grupo: 'Grupo', subgrupo: 'Subgrupo', marca: 'Marca', produtos: 'Produtos escolhidos', itens: 'Itens', previsao: 'Previsão de encerramento',
	colaboradores: 'Colaboradores', situacao: 'Situação', contagem: 'Contagem', recontagem: 'Recontagem', importacao: 'Importação', motivo: 'Motivo',
};

async function nomesColaboradores(ids) {
	if (!ids.length) return '';
	const l = await consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) n FROM ${PUB()}.cad_vend WHERE CODIGO IN (:ids) ORDER BY 1`, { ids });
	return l.map((x) => x.n).join(', ');
}

function previsaoDe(b) {
	const data = dataIso(b.previsao_data);
	const hora = horaValida(b.previsao_hora);
	if (b.previsao_data && !data) throw new ErroBalanco(422, 'A data prevista de encerramento é inválida.');
	if (b.previsao_hora && !hora) throw new ErroBalanco(422, 'A hora prevista de encerramento é inválida (use HH:MM).');
	return { data: data || null, hora: data ? (hora || '00:00:00') : null };
}

async function colaboradoresValidos(lista) {
	const ids = [...new Set((Array.isArray(lista) ? lista : []).map(pk).filter(Boolean))];
	if (!ids.length) return [];
	const existem = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO IN (:ids)`, { ids });
	if (existem.length !== ids.length) throw new ErroBalanco(422, 'Algum colaborador escolhido não existe.');
	return ids;
}

module.exports.criar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.NOVO, 'abrir balanços')) return;
		const b = req.body || {};
		const { problemas, filtros: f } = await filtrosDaAbertura(req, b);
		if (problemas.length) return res.status(422).json({ message: problemas.join(' '), problemas });
		const previsao = previsaoDe(b);
		const colaboradores = await colaboradoresValidos(b.colaboradores);
		const indice = await indiceSistema();
		const r = await principal.transaction((transaction) => servico.abrir({
			...f, previsao, colaboradores, usuario: numero(req.userId), indice, observacao: texto(b.observacao),
		}, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: r.codigo, acao: 'I', rotulos: ROTULOS, descricao: `balanço ${r.codigo} do setor ${f.setor}`,
			depois: {
				setor: `${f.setor} - ${f.setorNome}`, grupo: f.grupo || 'Todos', subgrupo: f.subgrupo || 'Todos', marca: f.marca || 'Todas',
				produtos: f.produtos.length ? f.produtos.join(', ') : '', itens: r.itens, situacao: 'Aberto',
				previsao: previsao.data ? `${previsao.data.split('-').reverse().join('/')} ${String(previsao.hora).slice(0, 5)}` : '',
				colaboradores: await nomesColaboradores(colaboradores),
			},
		});
		res.status(201).json({ message: `Balanço ${r.codigo} aberto com ${r.itens} produtos.`, codigo: r.codigo, itens: r.itens });
	} catch (e) {
		responderErro(res, e, 'abrir o balanço');
	}
};

module.exports.alterar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.NOVO, 'alterar balanços')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const b = req.body || {};
		const previsao = previsaoDe(b);
		const colaboradores = await colaboradoresValidos(b.colaboradores);
		const antes = {};
		await principal.transaction(async (transaction) => {
			const [atual] = await consultar(`SELECT SITUACAO situacao, ${filtros.SQL.PREVISAO} previsao FROM ${PRI()}.balancos b WHERE b.CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (atual.situacao !== 'A') throw new ErroBalanco(409, `O balanço ${codigo} não está aberto e não pode ser alterado.`);
			const ant = await consultar(`SELECT COLABORADOR_ID c FROM ${PRI()}.balanco_colaboradores WHERE BALANCO_ID = :codigo`, { codigo }, transaction);
			antes.previsao = atual.previsao ? atual.previsao.split(' ')[0].split('-').reverse().join('/') + ' ' + atual.previsao.split(' ')[1] : '';
			antes.colaboradores = await nomesColaboradores(ant.map((x) => numero(x.c)));
			await principal.query(`UPDATE ${PRI()}.balancos SET DATA_PREVISTA_ENCERRAMENTO = :d, HORA_PREVISTA_ENCERRAMENTO = :h WHERE CODIGO = :codigo`,
				{ replacements: { d: previsao.data || '0000-00-00', h: previsao.hora || '00:00:00', codigo }, transaction });
			await principal.query(`DELETE FROM ${PRI()}.balanco_colaboradores WHERE BALANCO_ID = :codigo`, { replacements: { codigo }, transaction });
			for (const c of colaboradores) await principal.query(`INSERT INTO ${PRI()}.balanco_colaboradores (BALANCO_ID, COLABORADOR_ID) VALUES (:codigo, :c)`, { replacements: { codigo, c }, transaction });
		});
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS, antes,
			depois: { previsao: previsao.data ? `${previsao.data.split('-').reverse().join('/')} ${String(previsao.hora).slice(0, 5)}` : '', colaboradores: await nomesColaboradores(colaboradores) },
		});
		res.json({ message: `Balanço ${codigo} alterado.` });
	} catch (e) {
		responderErro(res, e, 'alterar o balanço');
	}
};

/* ------------------------------------------------------------------ resumo e itens */

module.exports.resumo = async function (req, res) {
	try {
		// Quem só conta (089/090) também vê o cabeçalho do balanço na tela de contagem
		if (!await exigirAlguma(req, res, [PERMISSAO.CONSULTAR, PERMISSAO.CONTAGEM, PERMISSAO.RECONTAGEM], 'consultar os balanços')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const [l] = await consultar(`SELECT ${COLUNAS_BASE()}, IFNULL(t.valor_foto, 0) valor_foto, IFNULL(t.valor_contado, 0) valor_contado,
				${filtros.SQL.COLABORADORES()} colaboradores_nomes ${FROM()} WHERE b.CODIGO = :codigo`, { codigo });
		const colaboradores = await consultar(`SELECT bc.COLABORADOR_ID codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) nome FROM ${PRI()}.balanco_colaboradores bc
			LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = bc.COLABORADOR_ID WHERE bc.BALANCO_ID = :codigo ORDER BY 2`, { codigo });
		const custos = await pode(req, filtros.PERMISSAO_CUSTOS);
		const r = formatar(l);
		r.colaboradores = colaboradores.map((c) => ({ codigo: numero(c.codigo), nome: c.nome }));
		if (custos) { r.valor_foto = n7(l.valor_foto); r.valor_contado = n7(l.valor_contado); } else { delete r.valor_foto; delete r.valor_contado; }
		delete r.colaboradores_nomes;
		r.ver_custos = custos;
		r.estorno_impedido = null;
		if (r.situacao === 'E') {
			r.estorno_impedido = await principal.transaction(async (transaction) => {
				const amb = servico.ambiente(transaction);
				return servico.impedimentoEstorno(amb, await servico.lerBalanco(amb, codigo));
			});
		}
		r.casas = await casasDaEmpresa(r.filial);
		const [emp] = await consultar(`SELECT TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: numero(r.filial) }).catch(() => []);
		r.empresa_nome = emp ? emp.nome : '';
		res.json(r);
	} catch (e) {
		responderErro(res, e, 'consultar o balanço');
	}
};

const SITUACOES_ITEM = {
	contados: 'IF(i.REDIGIT <> 0 OR i.DIGIT <> 0, 1, 0) = 1',
	nao_contados: 'i.DIGIT = 0 AND i.REDIGIT = 0',
	recontados: 'i.REDIGIT <> 0',
	divergentes: 'i.REDIGIT <> 0 AND i.DIGIT <> i.REDIGIT',
	com_diferenca: `ABS({final} + i.QUANTIDADE_SEPARADA_PEDIDO - {saldo}) > 0.0000001`,
	sem_diferenca: `ABS({final} + i.QUANTIDADE_SEPARADA_PEDIDO - {saldo}) <= 0.0000001`,
};

/** SQL dos itens de um balanço (com saldo atual quando aberto; a foto do encerramento quando encerrado). */
async function consultaItens(codigo, q, { aberto }) {
	const final = 'IF(i.REDIGIT <> 0, i.REDIGIT, i.DIGIT)';
	const saldo = aberto ? 'IFNULL(ps.ESTOQUE, 0)' : 'i.ESTOQUE';
	const where = ['i.BALANCO = :codigo'];
	const repl = { codigo };
	const palavras = texto(q.texto).split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, n) => {
		repl[`t${n}`] = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`p.DESCRICAO LIKE :t${n}`, `p.NUM_ORIGINAL LIKE :t${n}`, `p.NUM_FABRICANTE LIKE :t${n}`, `ps.LOCAL_PRODUTO LIKE :t${n}`];
		if (/^\d+$/.test(t)) { repl[`n${n}`] = Number(t); ou.push(`i.PRODUTO = :n${n}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (SITUACOES_ITEM[q.situacao]) where.push(SITUACOES_ITEM[q.situacao].replace(/\{final\}/g, final).replace(/\{saldo\}/g, saldo));
	if (q.produtos) {
		const lista = String(q.produtos).split(',').map(numero).filter(Boolean).slice(0, 5000);
		if (lista.length) { where.push('i.PRODUTO IN (:produtos)'); repl.produtos = lista; }
	}
	const sql = `FROM ${PRI()}.itens_balanco i
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = i.PRODUTO
		LEFT JOIN ${PRI()}.prod_setor ps ON ps.PRODUTO = i.PRODUTO AND ps.SETOR = i.SETOR AND ps.LIG_COD_REFERENCIA = 0
		LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
		LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
		LEFT JOIN ${PUB()}.cad_pmar mm ON mm.CODIGO = p.MARCA
		WHERE ${where.join(' AND ')}`;
	const colunas = `i.PRODUTO produto, COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', i.PRODUTO)) descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia,
		NULLIF(TRIM(p.NUM_FABRICANTE), '') codigo_barras, NULLIF(TRIM(ps.LOCAL_PRODUTO), '') local, TRIM(g.NOME) grupo, TRIM(mm.DESCRICAO) marca,
		IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote, IFNULL(p.ATIVO, 'S') ativo, COALESCE(NULLIF(TRIM(u.SIGLA), ''), 'UND') unidade,
		IFNULL(NULLIF(u.FATOR_QTDE, 0), 1) fator_qtde, i.ESTOQUE foto, ${saldo} saldo, i.DIGIT digit, i.REDIGIT redigit, ${final} final,
		i.QUANTIDADE_SEPARADA_PEDIDO separado, (${final} + i.QUANTIDADE_SEPARADA_PEDIDO - ${saldo}) diferenca, i.CUSTO custo,
		IF(i.REDIGIT <> 0 OR i.DIGIT <> 0, 'S', 'N') contado, IF(i.REDIGIT <> 0 AND i.DIGIT <> i.REDIGIT, 'S', 'N') divergente`;
	return { sql, colunas, repl };
}

const ORDEM_ITENS = {
	produto: 'i.PRODUTO {d}', descricao: 'p.DESCRICAO {d}', referencia: 'p.NUM_ORIGINAL {d}, p.DESCRICAO', local: 'ps.LOCAL_PRODUTO {d}, p.DESCRICAO',
	diferenca: 'ABS(diferenca) {d}, p.DESCRICAO', digit: 'i.DIGIT {d}', redigit: 'i.REDIGIT {d}', saldo: 'saldo {d}', grupo: 'g.NOME {d}, p.DESCRICAO',
};

function ordemItens(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const d = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDEM_ITENS[pedida.campo]) return ORDEM_ITENS[pedida.campo].replace(/\{d\}/g, d);
	} catch (e) { /* padrão */ }
	if (ORDEM_ITENS[q.ordem_simples]) return ORDEM_ITENS[q.ordem_simples].replace(/\{d\}/g, 'ASC');
	return 'p.DESCRICAO ASC, i.PRODUTO';
}

const formatarItem = (l, custos) => {
	const r = {
		...l, produto: numero(l.produto), foto: n7(l.foto), saldo: n7(l.saldo), digit: n7(l.digit), redigit: n7(l.redigit), final: n7(l.final),
		separado: n7(l.separado), diferenca: n7(l.diferenca),
	};
	delete r.custo;
	delete r.fator_qtde;
	if (custos) { r.custo = n7(numero(l.custo) * (numero(l.fator_qtde) || 1)); r.valor_diferenca = Math.round(numero(l.diferenca) * r.custo * 100) / 100; }
	return r;
};

module.exports.itens = async function (req, res) {
	try {
		if (!await exigirAlguma(req, res, [PERMISSAO.CONSULTAR, PERMISSAO.CONTAGEM, PERMISSAO.RECONTAGEM], 'consultar os itens do balanço')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const [b] = await consultar(`SELECT SITUACAO s FROM ${PRI()}.balancos WHERE CODIGO = :codigo`, { codigo });
		const q = req.query;
		const c = await consultaItens(codigo, q, { aberto: b.s === 'A' });
		const [t] = await consultar(`SELECT COUNT(*) total ${c.sql}`, c.repl);
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT ${c.colunas} ${c.sql} ORDER BY ${ordemItens(q)} ${pagina}`, c.repl);
		const custos = await pode(req, filtros.PERMISSAO_CUSTOS);
		const lotes = await principal.transaction(async (transaction) => servico.lotesContados(servico.ambiente(transaction), codigo, linhas.filter((l) => l.controla_lote === 'S').map((l) => numero(l.produto))).catch(() => new Map()));
		res.json({
			total: numero(t.total), situacao: b.s, ver_custos: custos,
			data: linhas.map((l) => ({
				...formatarItem(l, custos),
				lotes: l.controla_lote === 'S' ? { contagem: (lotes.get(`${l.produto}|D`) || []).filter((x) => x.quantidade > 0 || x.estoque !== 0), recontagem: lotes.get(`${l.produto}|R`) || [] } : null,
			})),
		});
	} catch (e) {
		responderErro(res, e, 'consultar os itens do balanço');
	}
};

/* ------------------------------------------------------------------ contagem */

/** Produtos pelo texto lido ou digitado: códigos exatos primeiro (código, barras, referência, outro código), depois a descrição. */
async function localizarProdutos(busca, codigo) {
	const t = texto(busca);
	if (!t) return [];
	const campos = `p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, NULLIF(TRIM(p.NUM_FABRICANTE), '') codigo_barras,
		IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote, IFNULL(p.ATIVO, 'S') ativo, i.CODIGO item, i.DIGIT digit, i.REDIGIT redigit`;
	const join = `LEFT JOIN ${PRI()}.itens_balanco i ON i.PRODUTO = p.CODIGO AND i.BALANCO = :balanco`;
	const exatos = await consultar(`SELECT ${campos} FROM ${PUB()}.cad_prod p ${join}
		WHERE ${/^\d+$/.test(t) ? 'p.CODIGO = :n OR ' : ''}p.NUM_FABRICANTE = :t OR p.NUM_ORIGINAL = :t OR p.OUTRO_COD = :t
		ORDER BY i.CODIGO IS NULL, p.CODIGO = :n DESC LIMIT 20`, { t, n: /^\d+$/.test(t) ? Number(t) : -1, balanco: codigo }).catch(async () => consultar(`SELECT ${campos} FROM ${PUB()}.cad_prod p ${join}
		WHERE ${/^\d+$/.test(t) ? 'p.CODIGO = :n OR ' : ''}p.NUM_FABRICANTE = :t OR p.NUM_ORIGINAL = :t ORDER BY i.CODIGO IS NULL LIMIT 20`, { t, n: /^\d+$/.test(t) ? Number(t) : -1, balanco: codigo }));
	if (exatos.length) return exatos.map((x) => ({ ...x, exato: true }));
	const palavras = t.split(/\s+/).filter(Boolean).slice(0, 6);
	const repl = { balanco: codigo };
	const cond = palavras.map((w, n) => { repl[`w${n}`] = `%${w.replace(/[\\%_]/g, (c) => '\\' + c)}%`; return `(p.DESCRICAO LIKE :w${n} OR p.NUM_ORIGINAL LIKE :w${n})`; });
	return consultar(`SELECT ${campos} FROM ${PUB()}.cad_prod p ${join} WHERE ${cond.join(' AND ')} ORDER BY i.CODIGO IS NULL, p.DESCRICAO LIMIT 30`, repl);
}

module.exports.produto = async function (req, res) {
	try {
		if (!await exigirAlguma(req, res, [PERMISSAO.CONTAGEM, PERMISSAO.RECONTAGEM], 'lançar a contagem do balanço')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const lista = await localizarProdutos(req.query.busca, codigo);
		const ids = lista.map((x) => numero(x.codigo));
		const unids = await unidades.doProdutos(principal, ids);
		const [b] = await consultar(`SELECT SETOR setor FROM ${PRI()}.balancos WHERE CODIGO = :codigo`, { codigo });
		const doSetor = ids.length ? await principal.transaction((transaction) => servico.unidadesDoSetor(servico.ambiente(transaction), numero(b.setor), ids)) : new Map();
		const lotes = ids.length ? await principal.transaction((transaction) => servico.lotesContados(servico.ambiente(transaction), codigo, ids)) : new Map();
		res.json({
			data: lista.map((p) => ({
				codigo: numero(p.codigo), descricao: p.descricao, referencia: p.referencia, codigo_barras: p.codigo_barras, controla_lote: p.controla_lote,
				ativo: p.ativo, exato: !!p.exato, no_balanco: !!p.item, contagem: n7(p.digit), recontagem: n7(p.redigit),
				unidades: (unids.get(numero(p.codigo)) || []).map((u) => ({ id: u.id, sigla: u.sigla, descricao: u.descricao, fator: u.fator_qtde, fracionavel: u.fracionavel })),
				unidade_setor: doSetor.get(numero(p.codigo)) || null,
				lotes: p.controla_lote === 'S' ? { contagem: lotes.get(`${p.codigo}|D`) || [], recontagem: lotes.get(`${p.codigo}|R`) || [] } : null,
			})),
		});
	} catch (e) {
		responderErro(res, e, 'localizar o produto');
	}
};

const etapaDe = (v) => (v === 'recontagem' ? 'recontagem' : 'contagem');
const permissaoEtapa = (etapa) => (etapa === 'recontagem' ? PERMISSAO.RECONTAGEM : PERMISSAO.CONTAGEM);

module.exports.lancar = async function (req, res) {
	try {
		const b = req.body || {};
		const etapa = etapaDe(b.etapa);
		if (!await exigir(req, res, permissaoEtapa(etapa), `lançar a ${etapa} do balanço`)) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const produto = pk(b.produto);
		if (!produto) return res.status(422).json({ message: 'Escolha o produto.' });
		const quantidade = numeroTexto(b.quantidade);
		const [bal] = await consultar(`SELECT s.FILIAL filial FROM ${PRI()}.balancos b LEFT JOIN ${PRI()}.setores s ON s.CODIGO = b.SETOR WHERE b.CODIGO = :codigo`, { codigo });
		let unidade = null;
		if (numero(b.unidade)) {
			const [u] = await consultar(`SELECT CODIGO id, TRIM(SIGLA) sigla, FATOR_QTDE fator, FRACIONAVEL fracionavel FROM ${PUB()}.unid_prod WHERE CODIGO = :u AND PRODUTO = :produto`, { u: numero(b.unidade), produto });
			if (!u) return res.status(422).json({ message: 'A unidade escolhida não é deste produto.' });
			unidade = { ...u, fator: numero(u.fator) || 1 };
		}
		const lotes = Array.isArray(b.lotes) ? b.lotes.map((l) => ({ ...l, quantidade: numeroTexto(l.quantidade) })) : undefined;
		const casas = await casasDaEmpresa(bal && bal.filial);
		const indice = await indiceSistema();
		const r = await principal.transaction((transaction) => servico.lancar(codigo, {
			produto, etapa, modo: b.modo, quantidade, unidade, lotes, incluir: !!b.incluir, casas, indice,
		}, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS,
			descricao: `${etapa} do produto ${produto}${r.incluido ? ' (incluído no balanço)' : ''}`,
			antes: { [etapa]: `${produto} - ${r.item.descricao}: ${r.antes}` }, depois: { [etapa]: `${produto} - ${r.item.descricao}: ${r.depois}` },
		});
		res.json({
			message: `${r.item.descricao}: ${etapa} ${r.antes === r.depois ? 'sem alteração' : `de ${r.antes} para ${r.depois}`} ${r.unidade.sigla}.`,
			produto, descricao: r.item.descricao, etapa, antes: r.antes, depois: r.depois, unidade: r.unidade.sigla, incluido: r.incluido,
		});
	} catch (e) {
		responderErro(res, e, 'lançar a contagem');
	}
};

module.exports.zerar = async function (req, res) {
	try {
		const etapa = etapaDe(req.query.etapa);
		if (!await exigir(req, res, permissaoEtapa(etapa), `alterar a ${etapa} do balanço`)) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const produto = pk(req.params.produto);
		const r = await principal.transaction((transaction) => servico.zerar(codigo, { produto, etapa }, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS, descricao: `${etapa} do produto ${produto} zerada`,
			antes: { [etapa]: `${produto} - ${r.item.descricao}: ${r.antes}` }, depois: { [etapa]: `${produto} - ${r.item.descricao}: 0` },
		});
		res.json({ message: `${etapa === 'recontagem' ? 'Recontagem' : 'Contagem'} do produto ${produto} zerada.` });
	} catch (e) {
		responderErro(res, e, 'zerar a contagem');
	}
};

module.exports.divergencias = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.RECONTAGEM, 'resolver as divergências da recontagem')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const b = req.body || {};
		const usar = b.usar === 'recontagem' ? 'recontagem' : 'contagem';
		const produtos = (Array.isArray(b.produtos) ? b.produtos : []).map(pk).filter(Boolean);
		const r = await principal.transaction((transaction) => servico.resolverDivergencias(codigo, { produtos, usar }, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS,
			descricao: `divergências resolvidas: vale a ${usar} de ${r.antes.length} produto(s)`,
			antes: { [usar === 'contagem' ? 'recontagem' : 'contagem']: r.antes.map((a) => `${a.produto}: ${n7(usar === 'contagem' ? a.redigit : a.digit)}`).join('; ') },
			depois: { [usar === 'contagem' ? 'recontagem' : 'contagem']: r.antes.map((a) => `${a.produto}: ${n7(usar === 'contagem' ? a.digit : a.redigit)}`).join('; ') },
		});
		res.json({ message: `Vale a ${usar} em ${r.antes.length} produto(s).` });
	} catch (e) {
		responderErro(res, e, 'resolver as divergências');
	}
};

/* ------------------------------------------------------------------ importação de planilha */

/** Linhas da planilha resolvidas contra o balanço: encontradas (somadas por produto), não encontradas, fora, com lote. */
async function resolverImportacao(codigo, linhas) {
	const encontrados = new Map();
	const problemas = [];
	const cache = new Map();
	for (const [n, l] of linhas.entries()) {
		const cod = texto(l.codigo);
		const quantidade = numeroTexto(l.quantidade);
		const linha = numero(l.linha) || n + 1;
		if (!cod) { problemas.push({ linha, codigo: cod, motivo: 'sem código' }); continue; }
		if (!Number.isFinite(quantidade) || quantidade < 0) { problemas.push({ linha, codigo: cod, motivo: `quantidade inválida (${l.quantidade ?? ''})` }); continue; }
		let p = cache.get(cod.toLowerCase());
		if (p === undefined) {
			const lista = (await localizarProdutos(cod, codigo)).filter((x) => x.exato);
			p = lista.find((x) => x.item) || lista[0] || null;
			cache.set(cod.toLowerCase(), p);
		}
		if (!p) { problemas.push({ linha, codigo: cod, motivo: 'produto não encontrado (código, código de barras, referência ou outro código)' }); continue; }
		if (!p.item) { problemas.push({ linha, codigo: cod, produto: numero(p.codigo), descricao: p.descricao, motivo: 'produto fora deste balanço' }); continue; }
		if (p.controla_lote === 'S') { problemas.push({ linha, codigo: cod, produto: numero(p.codigo), descricao: p.descricao, motivo: 'controla lote/série: lance pela tela de contagem' }); continue; }
		const k = numero(p.codigo);
		const atual = encontrados.get(k) || { produto: k, descricao: p.descricao, quantidade: 0, linhas: [], contagem: n7(p.digit), recontagem: n7(p.redigit) };
		atual.quantidade = n7(atual.quantidade + quantidade);
		atual.linhas.push(linha);
		encontrados.set(k, atual);
	}
	return { encontrados: [...encontrados.values()], problemas };
}

module.exports.importar = async function (req, res) {
	try {
		const b = req.body || {};
		const etapa = etapaDe(b.etapa);
		if (!await exigir(req, res, permissaoEtapa(etapa), `importar a ${etapa} do balanço`)) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const modo = b.modo === 'substituir' ? 'substituir' : 'somar';
		const linhas = Array.isArray(b.linhas) ? b.linhas : [];
		if (!linhas.length) return res.status(422).json({ message: 'A planilha não tem linhas com código e quantidade.' });
		if (linhas.length > 20000) return res.status(422).json({ message: 'A planilha tem mais de 20.000 linhas: divida em arquivos menores.' });
		const [bal] = await consultar(`SELECT b.SITUACAO situacao, b.SETOR setor, s.FILIAL filial FROM ${PRI()}.balancos b LEFT JOIN ${PRI()}.setores s ON s.CODIGO = b.SETOR WHERE b.CODIGO = :codigo`, { codigo });
		if (bal.situacao !== 'A') return res.status(409).json({ message: `O balanço ${codigo} não está aberto.` });
		const r = await resolverImportacao(codigo, linhas);
		// a quantidade da planilha é na unidade do setor: a que ela não aceita (unidade sem fração, casas demais)
		// fica de fora já na conferência, em vez de recusar a importação inteira ao gravar
		const casas = await casasDaEmpresa(bal.filial);
		const unidadesSetor = r.encontrados.length
			? await principal.transaction((t) => servico.unidadesDoSetor(servico.ambiente(t), numero(bal.setor), r.encontrados.map((e) => e.produto)))
			: new Map();
		const aceitos = [];
		for (const e of r.encontrados) {
			const u = unidadesSetor.get(e.produto);
			const msg = u ? unidades.conferirQuantidade({ quantidade: e.quantidade, unidade: { sigla: u.sigla, fracionavel: u.fracionavel }, casas }) : null;
			if (!msg) { aceitos.push(e); continue; }
			for (const linha of e.linhas) r.problemas.push({ linha, codigo: String(e.produto), produto: e.produto, descricao: e.descricao, motivo: msg.replace(/^A quantidade/, `quantidade ${String(e.quantidade).replace('.', ',')}:`).replace(': deve', ' deve') });
		}
		r.problemas.sort((a, b2) => a.linha - b2.linha);
		const atual = (e) => (etapa === 'recontagem' ? e.recontagem : e.contagem);
		const previa = aceitos.map((e) => ({ ...e, antes: atual(e), depois: modo === 'substituir' ? e.quantidade : n7(atual(e) + e.quantidade) }));
		if (!b.gravar) return res.json({ etapa, modo, encontrados: previa, problemas: r.problemas });
		if (!previa.length) return res.status(422).json({ message: 'Nenhuma linha da planilha pode ser importada.', problemas: r.problemas });
		await principal.transaction(async (transaction) => {
			for (const e of previa) {
				// Substituir com zero zera o item; somar zero não muda nada
				if (modo === 'somar' && !(e.quantidade > 0)) continue;
				await servico.lancar(codigo, { produto: e.produto, etapa, modo, quantidade: e.quantidade, casas }, { transaction });
			}
		});
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS,
			descricao: `importação da ${etapa} (${modo === 'substituir' ? 'substituindo' : 'somando'}): ${previa.length} produto(s)`,
			depois: { importacao: previa.slice(0, 200).map((e) => `${e.produto}: ${e.antes} → ${e.depois}`).join('; ') + (previa.length > 200 ? ` e mais ${previa.length - 200}` : '') },
		});
		res.json({ message: `${etapa === 'recontagem' ? 'Recontagem' : 'Contagem'} importada: ${previa.length} produto(s)${r.problemas.length ? `; ${r.problemas.length} linha(s) ignorada(s)` : ''}.`, importados: previa.length, problemas: r.problemas });
	} catch (e) {
		responderErro(res, e, 'importar a contagem');
	}
};

/* ------------------------------------------------------------------ encerramento, estorno e exclusão */

function resumoPublico(r, custos) {
	const item = (a) => {
		const x = {
			produto: a.produto, descricao: a.descricao, referencia: a.referencia, unidade: a.unidade.sigla, saldo: a.saldo, digit: a.digit, redigit: a.redigit,
			final: a.final, separado: a.separado, diferenca: a.diferenca, contado: a.contado, controla_lote: a.controla_lote, aviso: a.aviso_lotes || null,
		};
		if (custos) x.valor = Math.round(a.diferenca * numero(a.custo) * (numero(a.unidade.fator) || 1) * 100) / 100;
		return x;
	};
	const saida = {
		itens: r.itens, contados: r.contados, nao_contados: r.nao_contados, zerados: r.zerados, divergentes: r.divergentes, com_diferenca: r.com_diferenca,
		entradas: r.entradas, saidas: r.saidas, avisos: r.avisos,
		lista_diferencas: r.lista_diferencas.map(item), lista_zerados: r.lista_zerados.map(item), lista_divergentes: r.lista_divergentes.map(item),
	};
	if (custos) Object.assign(saida, { valor_entradas: r.valor_entradas, valor_saidas: r.valor_saidas, valor_zerados: r.valor_zerados });
	return saida;
}

module.exports.previaEncerramento = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.ENCERRAR, 'encerrar balanços')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const r = await principal.transaction((transaction) => servico.previaEncerramento(codigo, { transaction }));
		const custos = await pode(req, filtros.PERMISSAO_CUSTOS);
		res.json({ codigo, ver_custos: custos, ...resumoPublico(r, custos) });
	} catch (e) {
		responderErro(res, e, 'calcular a prévia do encerramento');
	}
};

module.exports.encerrar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.ENCERRAR, 'encerrar balanços')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const indice = await indiceSistema();
		const r = await principal.transaction((transaction) => servico.encerrar(codigo, { aceitarDivergencias: !!(req.body && req.body.aceitar_divergencias), indice, req }, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS,
			descricao: `encerrado: ${r.resumo.com_diferenca} produto(s) com diferença, ${r.resumo.zerados} não contado(s) zerado(s)`,
			antes: { situacao: 'Aberto' }, depois: { situacao: `Encerrado em ${r.encerrado_em.split(' ')[0].split('-').reverse().join('/')} ${r.encerrado_em.split(' ')[1].slice(0, 5)}` },
		});
		res.json({
			message: `Balanço ${codigo} encerrado: ${r.movimentos} movimento(s) de estoque gravado(s).`, movimentos: r.movimentos, avisos: r.avisos,
			com_diferenca: r.resumo.com_diferenca, zerados: r.resumo.zerados,
		});
	} catch (e) {
		responderErro(res, e, 'encerrar o balanço');
	}
};

module.exports.estornar = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.CANCELAR, 'estornar balanços')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const motivo = texto(req.body && req.body.motivo);
		if (!motivo) return res.status(422).json({ message: 'Informe o motivo do estorno.', campos: ['motivo'] });
		if (motivo.length > 500) return res.status(422).json({ message: 'O motivo aceita até 500 caracteres.' });
		const r = await principal.transaction((transaction) => servico.estornar(codigo, { req }, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'A', rotulos: ROTULOS, descricao: `estornado (${r.movimentos} movimento(s) desfeito(s))`,
			antes: { situacao: 'Encerrado' }, depois: { situacao: 'Aberto (estornado)', motivo },
		});
		res.json({ message: `Balanço ${codigo} estornado: ${r.movimentos} movimento(s) desfeito(s) e o balanço voltou a ficar aberto.`, movimentos: r.movimentos });
	} catch (e) {
		responderErro(res, e, 'estornar o balanço');
	}
};

module.exports.excluir = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.CANCELAR, 'excluir balanços')) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const r = await principal.transaction((transaction) => servico.excluir(codigo, { transaction }));
		await auditoria.registrar(req, {
			tabela: 'balancos', entidade: 'Balanço', registroId: codigo, acao: 'E', rotulos: ROTULOS, descricao: `balanço ${codigo} excluído`,
			antes: { setor: `${r.balanco.setor} - ${r.balanco.setor_nome || ''}`, itens: r.itens, contagem: `${r.contados} produto(s) contado(s)`, situacao: 'Aberto' },
		});
		res.json({ message: `Balanço ${codigo} excluído.` });
	} catch (e) {
		responderErro(res, e, 'excluir o balanço');
	}
};

/* ------------------------------------------------------------------ relatórios */

const RELATORIOS = {
	contagem: { permissao: PERMISSAO.FORMULARIO, nome: 'Formulário de contagem' },
	branco: { permissao: PERMISSAO.RELATORIOS, nome: 'Formulário de contagem (em branco)' },
	acompanhamento: { permissao: PERMISSAO.RELATORIOS, nome: 'Relatório de acompanhamento' },
	final: { permissao: PERMISSAO.FINAL, nome: 'Relatório final de balanço' },
	diferenca: { permissao: PERMISSAO.DIFERENCA, nome: 'Diferença entre balanço (contagem) e estoque' },
	pedidos: { permissao: PERMISSAO.RELATORIOS, nome: 'Pedidos em aberto' },
	lotes: { permissao: PERMISSAO.RELATORIOS, nome: 'Lotes e séries contados' },
};

async function cabecalho(codigo) {
	const [l] = await consultar(`SELECT ${COLUNAS_BASE()} ${FROM()} WHERE b.CODIGO = :codigo`, { codigo });
	return formatar(l);
}

module.exports.relatorio = async function (req, res) {
	try {
		const tipo = String(req.query.tipo || '');
		const rel = RELATORIOS[tipo];
		if (!rel) return res.status(422).json({ message: 'Relatório inválido.' });
		if (!await exigir(req, res, rel.permissao, `emitir o ${rel.nome.toLowerCase()}`)) return;
		const codigo = await balancoVisivel(req, req.params.id);
		const cab = await cabecalho(codigo);
		const custos = await pode(req, filtros.PERMISSAO_CUSTOS);
		const q = { ...req.query };
		if (tipo === 'final' && cab.situacao !== 'E') return res.status(409).json({ message: 'O relatório final só pode ser emitido com o balanço encerrado.' });
		if (tipo === 'diferenca' && !q.situacao) q.situacao = q.todos === '1' ? '' : 'com_diferenca';
		if (tipo === 'pedidos') {
			const [b] = await consultar(`SELECT b.SETOR setor, s.FILIAL filial, CONCAT(b.DATA_ABERT, ' ', b.HORA_ABERT) abertura FROM ${PRI()}.balancos b LEFT JOIN ${PRI()}.setores s ON s.CODIGO = b.SETOR WHERE b.CODIGO = :codigo`, { codigo });
			const linhas = await consultar(`SELECT co.CODIGO pedido, DATE_FORMAT(co.DATA_CADASTRO, '%Y-%m-%d') data, co.SITUACAO situacao, TRIM(c.NOME) cliente,
					po.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(po.UNIDADE) unidade,
					GREATEST(po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0), 0) * IF(co.TIPO = '5', -1, 1) pendente,
					IF(EXISTS (SELECT 1 FROM ${PRI()}.pedido_separado ps WHERE ps.PEDIDO_ID = co.CODIGO), 'S', 'N') separado
				FROM ${PRI()}.cad_orca co JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = co.CODIGO
				JOIN ${PRI()}.itens_balanco i ON i.BALANCO = :codigo AND i.PRODUTO = po.PRODUTO
				LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = co.CLIENTE
				WHERE co.SITUACAO IN ('AI', 'AP', 'FP') AND (co.SETOR = :setor OR (IFNULL(co.SETOR, 0) = 0 AND co.FILIAL = :filial))
					AND CONCAT(co.DATA_CADASTRO, ' ', IFNULL(co.HORA_CADASTRO, '00:00:00')) <= :abertura AND po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0) > 0
				ORDER BY co.CODIGO, po.ITEM LIMIT 20000`, { codigo, setor: numero(b.setor), filial: numero(b.filial), abertura: b.abertura }).catch(() => consultar(`SELECT co.CODIGO pedido, DATE_FORMAT(co.DATA_CADASTRO, '%Y-%m-%d') data, co.SITUACAO situacao, '' cliente,
					po.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(po.UNIDADE) unidade, GREATEST(po.QUANTIDADE - IFNULL(po.QTDE_MOV, 0), 0) pendente, 'N' separado
				FROM ${PRI()}.cad_orca co JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = co.CODIGO JOIN ${PRI()}.itens_balanco i ON i.BALANCO = :codigo AND i.PRODUTO = po.PRODUTO
				LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO
				WHERE co.SITUACAO IN ('AI', 'AP', 'FP') AND (co.SETOR = :setor OR (IFNULL(co.SETOR, 0) = 0 AND co.FILIAL = :filial)) AND co.DATA_CADASTRO <= :dia
				ORDER BY co.CODIGO LIMIT 20000`, { codigo, setor: numero(b.setor), filial: numero(b.filial), dia: String(b.abertura).slice(0, 10) }));
			return res.json({ tipo, nome: rel.nome, balanco: cab, data: linhas.map((l) => ({ ...l, pendente: n7(l.pendente) })) });
		}
		if (tipo === 'lotes') {
			const linhas = await consultar(`SELECT l.PRODUTO produto, TRIM(p.DESCRICAO) descricao, l.DIG_REDIG etapa, l.LOTE_SERIE lote_serie, TRIM(l.LOTE) lote, TRIM(l.SERIE) serie,
					IF(l.DATA_VALID > '1900-01-01', DATE_FORMAT(l.DATA_VALID, '%Y-%m-%d'), NULL) validade, l.ESTOQUE estoque, l.QTDE quantidade
				FROM ${PRI()}.lotes_series_balanco l LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = l.PRODUTO
				WHERE l.BALANCO = :codigo ORDER BY p.DESCRICAO, l.PRODUTO, l.DIG_REDIG, l.LOTE, l.SERIE`, { codigo });
			return res.json({ tipo, nome: rel.nome, balanco: cab, data: linhas.map((l) => ({ ...l, estoque: n7(l.estoque), quantidade: n7(l.quantidade), etapa: l.etapa === 'R' ? 'Recontagem' : 'Contagem' })) });
		}
		const c = await consultaItens(codigo, q, { aberto: cab.situacao === 'A' });
		const linhas = await consultar(`SELECT ${c.colunas} ${c.sql} ORDER BY ${ordemItens(q)} LIMIT 50000`, c.repl);
		const data = linhas.map((l) => formatarItem(l, custos));
		const totais = { itens: data.length, final: n7(data.reduce((s, d) => s + d.final, 0)), saldo: n7(data.reduce((s, d) => s + d.saldo, 0)), diferenca: n7(data.reduce((s, d) => s + d.diferenca, 0)) };
		if (custos) {
			totais.valor_final = Math.round(data.reduce((s, d) => s + d.final * numero(d.custo), 0) * 100) / 100;
			totais.valor_saldo = Math.round(data.reduce((s, d) => s + d.saldo * numero(d.custo), 0) * 100) / 100;
			totais.valor_diferenca = Math.round(data.reduce((s, d) => s + numero(d.valor_diferenca), 0) * 100) / 100;
		}
		res.json({ tipo, nome: rel.nome, balanco: cab, ver_custos: custos, totais, data });
	} catch (e) {
		responderErro(res, e, 'gerar o relatório do balanço');
	}
};

/** Produtos ativos do setor que não entraram em nenhum balanço aberto no período (desktop u_relProdutosContagemBalanco). */
module.exports.faltantes = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSAO.RELATORIOS, 'emitir o relatório de produtos faltantes para contagem')) return;
		const setor = pk(req.query.setor);
		if (!setor) return res.status(422).json({ message: 'Escolha o setor.' });
		const permitidos = await setoresPermitidos(req);
		const s = permitidos.find((x) => numero(x.codigo) === setor);
		if (!s) return res.status(403).json({ message: `Você não tem acesso ao setor ${setor}: a empresa dele não está liberada para você.` });
		const inicio = dataIso(req.query.data_inicial) || '1900-01-01';
		const fim = dataIso(req.query.data_final) || '9999-12-31';
		const ordem = { descricao: 'p.DESCRICAO', local: 'ps.LOCAL_PRODUTO, p.DESCRICAO', codigo: 'p.CODIGO' }[req.query.ordem] || 'p.DESCRICAO';
		const linhas = await consultar(`SELECT p.CODIGO produto, TRIM(p.DESCRICAO) descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia, ps.ESTOQUE estoque,
				NULLIF(TRIM(ps.LOCAL_PRODUTO), '') local, TRIM(g.NOME) grupo, TRIM(sg.DESCRICAO) subgrupo, TRIM(mm.DESCRICAO) marca
			FROM ${PRI()}.prod_setor ps JOIN ${PUB()}.cad_prod p ON p.CODIGO = ps.PRODUTO
			LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO LEFT JOIN ${PUB()}.subgrupos sg ON sg.CODIGO = p.SUBGRUPO AND sg.COD_GRUPO = p.GRUPO
			LEFT JOIN ${PUB()}.cad_pmar mm ON mm.CODIGO = p.MARCA
			WHERE ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0 AND IFNULL(p.ATIVO, 'S') <> 'N'
				AND NOT EXISTS (SELECT 1 FROM ${PRI()}.itens_balanco i JOIN ${PRI()}.balancos b ON b.CODIGO = i.BALANCO
					WHERE i.PRODUTO = ps.PRODUTO AND i.SETOR = ps.SETOR AND b.DATA_ABERT BETWEEN :inicio AND :fim)
			ORDER BY ${ordem} LIMIT 50000`, { setor, inicio, fim });
		res.json({ tipo: 'faltantes', nome: 'Produtos faltantes para contagem', setor: s, data_inicial: inicio, data_final: fim, data: linhas.map((l) => ({ ...l, estoque: n7(l.estoque) })) });
	} catch (e) {
		responderErro(res, e, 'gerar o relatório de produtos faltantes');
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports._teste = { resolverImportacao, numeroTexto, filtrosDaAbertura };
