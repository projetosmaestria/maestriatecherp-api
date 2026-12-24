const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, catalogoPublico, ErroFiltro } = require('../../utils/filtro_avancado');
const fontes = require('../../services/relatorios/fontes');
const definicoes = require('../../services/relatorios/definicao');
const motor = require('../../services/relatorios/motor');
const modelos = require('../../services/relatorios/modelos');
const execucao = require('../../services/relatorios/execucao');
const filtrosTela = require('./relatorio_personalizado_filtros');

/*
 * Meus relatórios: gerador de relatórios montado pelo usuário, sem SQL (docs/gerador_relatorios/01_analise.md).
 *
 *   GET    /relatorios_personalizados              os meus e os compartilhados (filtros, ordem, offset, limit, avancado, colunas)
 *   GET    /relatorios_personalizados/filtros      catálogo do filtro avançado da listagem
 *   GET    /relatorios_personalizados/fontes       assuntos, com o que falta liberar em cada um
 *   GET    /relatorios_personalizados/fontes/:fonte  campos, filtros, datas e opções para montar
 *   GET    /relatorios_personalizados/:id          relatório com a definição e as perguntas ao abrir
 *   POST   /relatorios_personalizados              novo; PUT /:id altera; DELETE /:id exclui
 *   POST   /relatorios_personalizados/executar     { id, respostas, periodo } ou { definicao }, com modo previa | arquivo
 *
 * Tudo segue as permissões do próprio colaborador: além da 1071, cada execução confere a permissão e a visibilidade da
 * tela de origem (acesso() da fonte), inclusive nos relatórios compartilhados por outra pessoa.
 */

const P = () => bancoEmpresa.prefixo();
const TABELA = () => `${P()}_principal.relatorio_personalizado`;
const EXEC = () => `${P()}_principal.relatorio_personalizado_execucao`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements) => db_principal.query(sql, { replacements });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Venda e Faturamento, Contábil e Escrita ou Financeiro &gt; Supervisor &gt; 1071 - Meus relatórios';
const PERMISSOES = {
	consultar: ['1071.01', 'Consultar'], novo: ['1071.02', 'Novo'], alterar: ['1071.03', 'Alterar'], excluir: ['1071.04', 'Excluir'],
	exportar: ['1071.05', 'Exportar'], compartilhar: ['1071.06', 'Compartilhar com todos'],
};
const LOG = {
	tabela: 'relatorio_personalizado', entidade: 'Relatório personalizado',
	rotulos: { nome: 'Nome', descricao: 'Descrição', fonte: 'Assunto', compartilhado: 'Para todos', ativo: 'Ativo', definicao: 'Montagem' },
};
const DIAS_EXECUCAO = 90;
const PREVIA_LENTA_MS = 5000;

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const usuarioDe = (req) => Number(req.userId) || 0;
const supervisor = (req) => !!req.restrito || helper.ehSupervisor(req.supervisor);
const pode = (req, acao) => helper.verificarPermissao(PERMISSOES[acao][0], req.userId);

class Negado extends Error {
	constructor(message, permissao = null) { super(message); this.permissao = permissao; }
}

async function exigir(req, acao, oque) {
	if (await pode(req, acao)) return;
	const [codigo, nome] = PERMISSOES[acao];
	throw new Negado(`Você não tem permissão para ${oque}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome} (${codigo})</small>`, codigo);
}

/** Rota com as respostas de erro comuns: 403, 404, 422 (com a lista) e 500. */
const rota = (oque, trabalho) => async (req, res) => {
	try {
		await exigir(req, 'consultar', 'abrir os relatórios');
		await trabalho(req, res);
	} catch (erro) {
		if (res.headersSent || res.destroyed) return;
		if (erro instanceof Negado) res.status(403).json({ message: erro.message, permissao: erro.permissao });
		else if (erro instanceof definicoes.ErroRelatorio) res.status(erro.status).json({ message: erro.message, erros: erro.erros });
		else if (erro instanceof ErroFiltro) res.status(422).json({ message: erro.message, erros: [erro.message] });
		else {
			console.error(`Meus relatórios: erro ao ${oque}:`, erro);
			res.status(500).json({ message: `Erro ao ${oque}.` });
		}
	}
};

// As mensagens aparecem como HTML na tela
const semHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const naoEncontrado = () => new definicoes.ErroRelatorio('Relatório não encontrado.', 404);

function lerDefinicao(texto) {
	try { return JSON.parse(texto); } catch (e) { return {}; }
}

/** Permissão para cada campo da fonte: os que têm código próprio (ex.: custos) só com ele. */
async function permitidoNaFonte(req, fonte, acesso) {
	const codigos = [...new Set([...Object.values(fonte.campos()), ...Object.values(fonte.filtros())].map((c) => c.permissao).filter(Boolean))];
	const liberados = new Set();
	for (const codigo of codigos) if (await helper.verificarPermissao(codigo, req.userId)) liberados.add(codigo);
	return (chave, campo) => (!campo.permissao || liberados.has(campo.permissao)) && (!acesso.permitido || acesso.permitido(chave, campo));
}

/** Fonte com o acesso do colaborador conferido (403 com o caminho da permissão da tela de origem). */
async function abrirFonte(req, chave) {
	const fonte = fontes.obter(chave);
	if (!fonte) throw new definicoes.ErroRelatorio('Assunto do relatório desconhecido.');
	const acesso = await fonte.acesso(req);
	if (acesso.negado) throw new Negado(acesso.negado, acesso.permissao);
	return { fonte, acesso, permitido: await permitidoNaFonte(req, fonte, acesso) };
}

/** Relatório que o usuário pode abrir: o dele ou um compartilhado (404 nos demais). */
async function lerRelatorio(req, id) {
	const [r] = await consultar(`
		SELECT r.ID id, r.NOME nome, r.DESCRICAO descricao, r.FONTE fonte, r.DEFINICAO definicao, r.COMPARTILHADO compartilhado, r.ATIVO ativo,
		       r.USUARIO_ID usuario_id, ${filtrosTela.nomeDono()} usuario_nome,
		       DATE_FORMAT(r.DATA_CADASTRO, '%Y-%m-%d %H:%i') data_cadastro, DATE_FORMAT(r.DATA_ALTERACAO, '%Y-%m-%d %H:%i') data_alteracao
		  FROM ${TABELA()} r WHERE r.ID = :id AND (r.USUARIO_ID = :usuario OR r.COMPARTILHADO = 'S')`, { id: Number(id) || 0, usuario: usuarioDe(req) });
	if (!r) throw naoEncontrado();
	return { ...r, definicao: lerDefinicao(r.definicao) };
}

const podeMexer = (req, r) => Number(r.usuario_id) === usuarioDe(req) || supervisor(req);
function exigirDono(req, r, oque) {
	if (!podeMexer(req, r)) throw new Negado(`Só quem criou o relatório (ou um supervisor) pode ${oque}. Use "Salvar como novo" para ter uma cópia sua.`);
}

const ORDENS = {
	id: 'r.ID', nome: 'r.NOME', fonte: 'r.FONTE', usuario_nome: 'usuario_nome', compartilhado: 'r.COMPARTILHADO',
	data_alteracao: 'r.DATA_ALTERACAO', ativo: 'r.ATIVO',
};

module.exports.index = rota('listar os relatórios', async (req, res) => {
	const q = req.query;
	const onde = ["(r.USUARIO_ID = :usuario OR r.COMPARTILHADO = 'S')"];
	const valores = { usuario: usuarioDe(req) };
	const texto = String(q.texto || '').trim();
	if (texto) { onde.push('(r.NOME LIKE :texto OR r.DESCRICAO LIKE :texto)'); valores.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; }
	if (q.fonte) { onde.push('r.FONTE = :fonte'); valores.fonte = String(q.fonte); }
	if (['S', 'N'].includes(q.ativo)) { onde.push('r.ATIVO = :ativo'); valores.ativo = q.ativo; }
	if (q.dono === 'meus') onde.push('r.USUARIO_ID = :usuario');
	else if (q.dono === 'outros') onde.push('r.USUARIO_ID <> :usuario');
	if (q.avancado) {
		const f = compilar(q.avancado, filtrosTela.campos(), { permitido: await filtrosTela.permitido(req) });
		if (f.sql) { onde.push(f.sql); Object.assign(valores, f.repl); }
	}
	const filtro = onde.join(' AND ');
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${TABELA()} r WHERE ${filtro}`, valores);
	if (q.somente_total === '1') return res.json({ total: Number(total) });

	const catalogo = filtrosTela.colunas();
	const colunas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : [];
	let ordem = 'r.NOME';
	try {
		const [o] = JSON.parse(q.ordem || '[]');
		const expr = o && (ORDENS[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		if (expr) ordem = `${expr} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	const todos = String(q.limit) === '-1';
	const linhas = await consultar(`
		SELECT r.ID id, r.NOME nome, r.DESCRICAO descricao, r.FONTE fonte, r.COMPARTILHADO compartilhado, r.ATIVO ativo, r.USUARIO_ID usuario_id,
		       ${filtrosTela.nomeDono()} usuario_nome, DATE_FORMAT(r.DATA_ALTERACAO, '%Y-%m-%d') data_alteracao ${colunasGrid.selectExtra(catalogo, colunas)}
		  FROM ${TABELA()} r WHERE ${filtro} ORDER BY ${ordem}, r.ID LIMIT :limit OFFSET :offset`,
	{ ...valores, limit: todos ? 50000 : Math.min(Math.max(parseInt(q.limit, 10) || 25, 1), 100), offset: todos ? 0 : Math.max(parseInt(q.offset, 10) || 0, 0) });

	const bloqueios = {};
	for (const chave of new Set(linhas.map((l) => l.fonte))) {
		const fonte = fontes.obter(chave);
		bloqueios[chave] = fonte ? (await fonte.acesso(req)).negado || null : 'Este relatório usa um assunto que não existe nesta versão.';
	}
	res.json({
		total: Number(total),
		data: linhas.map((l) => ({
			...l, fonte_nome: (fontes.obter(l.fonte) || { nome: l.fonte }).nome, meu: Number(l.usuario_id) === usuarioDe(req),
			pode_alterar: podeMexer(req, l), bloqueado: bloqueios[l.fonte],
		})),
	});
});

module.exports.filtros = rota('carregar os filtros', (req, res) => filtrosTela.catalogo(req, res));

module.exports.fontes = rota('carregar os assuntos', async (req, res) => {
	const saida = [];
	for (const f of fontes.todas()) {
		const acesso = await f.acesso(req);
		saida.push({ fonte: f.chave, nome: f.nome, descricao: f.descricao, modulo: f.modulo, nivel: f.nivel, bloqueado: acesso.negado || null });
	}
	res.json({ data: saida });
});

/** Modelos prontos, com a permissão que falta para usar cada um (a do assunto ou a de um campo). */
module.exports.modelos = rota('carregar os modelos', async (req, res) => {
	const porFonte = new Map();
	const saida = [];
	for (const m of modelos.todos()) {
		const fonte = fontes.obter(m.fonte);
		if (!porFonte.has(m.fonte)) {
			const acesso = await fonte.acesso(req);
			porFonte.set(m.fonte, { negado: acesso.negado || null, permitido: acesso.negado ? null : await permitidoNaFonte(req, fonte, acesso) });
		}
		const { negado, permitido } = porFonte.get(m.fonte);
		let bloqueado = negado;
		if (!negado) {
			try { definicoes.validar(m.definicao, fonte, { permitido, paraSalvar: true, hoje: hoje() }); } catch (erro) {
				if (!(erro instanceof definicoes.ErroRelatorio)) throw erro;
				bloqueado = `Este modelo usa campos que não estão liberados para você.<br><br>${erro.message}`;
			}
		}
		saida.push({ ...m, modulo: fonte.modulo, fonte_nome: fonte.nome, bloqueado });
	}
	res.json({ data: saida });
});

const paraLista = (obj) => Object.entries(obj).map(([valor, v]) => ({ valor, texto: v.rotulo || v, ...(v.ajuda ? { ajuda: v.ajuda } : {}) }));

/** Colunas e totais com que a montagem começa, só com o que o usuário pode usar. */
function montagemInicial(fonte, permitido) {
	const campos = fonte.campos();
	const pode = (k) => campos[k] && permitido(k, campos[k]);
	const { colunas, totais } = fonte.inicial;
	return { colunas: colunas.filter(pode), totais: totais.filter((t) => pode(t.campo)) };
}

module.exports.fonte = rota('carregar os campos do assunto', async (req, res) => {
	const { fonte, acesso, permitido } = await abrirFonte(req, req.params.fonte);
	const { listas, disponiveis } = await fonte.listas(req);
	const filtros = catalogoPublico(fonte.filtros(), permitido)
		.filter((c) => !disponiveis || disponiveis.has(c.campo))
		.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
		.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
	res.json({
		fonte: fonte.chave, nome: fonte.nome, nivel: fonte.nivel, aviso: acesso.aviso || null,
		campos: Object.entries(fonte.campos()).filter(([k, c]) => permitido(k, c)).map(([campo, c]) => ({
			campo, rotulo: c.rotulo, grupo: c.grupo, tipo: c.tipo, ajuda: c.ajuda || '', agrupa: c.agrupa !== false,
			funcoes: definicoes.funcoesDoCampo(c), distintos: c.distintos || null,
		})),
		filtros, datas: paraLista(fonte.datas), opcoes: paraLista(fonte.opcoes || {}),
		inicial: montagemInicial(fonte, permitido),
		periodos: paraLista(definicoes.PERIODOS), intervalos: paraLista(definicoes.INTERVALOS), graficos: paraLista(definicoes.GRAFICOS), funcoes: paraLista(definicoes.FUNCOES),
		limites: { colunas: definicoes.MAX_COLUNAS, grupos: definicoes.MAX_GRUPOS, totais: definicoes.MAX_TOTAIS, meses: definicoes.MAX_MESES, previa: motor.LIMITE_PREVIA, arquivo: motor.LIMITE_ARQUIVO },
	});
});

/** O que o relatório pergunta ao abrir: o período e as condições "perguntar ao usar". */
function perguntasDe(definicao, fonte) {
	const catalogo = fonte.filtros();
	return {
		periodo: definicao.periodo && definicao.periodo.perguntar === 'S' ? definicao.periodo : null,
		condicoes: definicoes.perguntas(definicao.filtro).map((c, indice) => ({
			indice, campo: c.campo, operador: c.operador, valor: c.valor ?? null, rotulo: (catalogo[c.campo] || { rotulo: c.campo }).rotulo,
		})),
	};
}

module.exports.read = rota('abrir o relatório', async (req, res) => {
	const r = await lerRelatorio(req, req.params.id);
	const fonte = fontes.obter(r.fonte);
	const negado = fonte ? (await fonte.acesso(req)).negado : 'Este relatório usa um assunto que não existe nesta versão.';
	res.json({
		...r, fonte_nome: fonte ? fonte.nome : r.fonte, meu: Number(r.usuario_id) === usuarioDe(req), pode_alterar: podeMexer(req, r),
		bloqueado: negado || null, perguntas: fonte ? perguntasDe(r.definicao, fonte) : null, montagem: montagem(r.definicao, fonte),
	});
});

async function validarCadastro(req, atual = null) {
	const b = req.body || {};
	const erros = [];
	const nome = String(b.nome ?? (atual ? atual.nome : '')).trim();
	const descricao = String(b.descricao ?? (atual ? atual.descricao || '' : '')).trim();
	if (!nome) erros.push('Informe o nome do relatório.');
	if (nome.length > 80) erros.push('O nome deve ter até 80 caracteres.');
	if (descricao.length > 250) erros.push('A descrição deve ter até 250 caracteres.');
	const compartilhado = (b.compartilhado ?? (atual ? atual.compartilhado : 'N')) === 'S' ? 'S' : 'N';
	const ativo = (b.ativo ?? (atual ? atual.ativo : 'S')) === 'N' ? 'N' : 'S';
	if (compartilhado === 'S' && (!atual || atual.compartilhado !== 'S')) await exigir(req, 'compartilhar', 'compartilhar relatórios com todos');

	const recebida = b.definicao !== undefined ? b.definicao : (atual && atual.definicao);
	const crua = typeof recebida === 'string' ? lerDefinicao(recebida) : recebida;
	let definicao = null;
	const { fonte, permitido } = await abrirFonte(req, (crua || {}).fonte);
	try {
		definicao = definicoes.validar(crua, fonte, { permitido, paraSalvar: true, hoje: hoje() }).definicao;
	} catch (erro) {
		if (!(erro instanceof definicoes.ErroRelatorio)) throw erro;
		erros.push(...erro.erros);
	}
	if (nome) {
		const [repetido] = await consultar(`SELECT ID FROM ${TABELA()} WHERE USUARIO_ID = :usuario AND NOME = :nome AND ID <> :id`,
			{ usuario: atual ? Number(atual.usuario_id) : usuarioDe(req), nome: nome.slice(0, 80), id: atual ? atual.id : 0 });
		if (repetido) erros.push(`Já existe um relatório chamado "${semHtml(nome)}". Escolha outro nome.`);
	}
	if (erros.length) throw new definicoes.ErroRelatorio(erros);
	return { nome, descricao: descricao || null, fonte: fonte.chave, compartilhado, ativo, definicao };
}

/** Montagem legível, em pares [rótulo, texto]: prévia da listagem e histórico de alterações. */
function montagem(def, fonte) {
	const campos = fonte ? fonte.campos() : {};
	const nome = (c) => (campos[c] ? campos[c].rotulo : c);
	const br = (d) => String(d).split('-').reverse().join('/');
	const partes = [];
	const p = def.periodo;
	if (p) partes.push(['Período', `${definicoes.PERIODOS[p.tipo] || ''}${p.inicio ? ` (${br(p.inicio)} a ${br(p.fim)})` : ''} por ${fonte && fonte.datas[p.data] ? fonte.datas[p.data].rotulo.toLowerCase() : p.data}`]);
	if ((def.grupos || []).length) partes.push(['Grupos', def.grupos.map((g) => nome(g.campo)).join(', ')]);
	if ((def.totais || []).length) partes.push(['Totais', def.totais.map((t) => (t.campo && campos[t.campo] ? motor.rotuloTotal(t, campos) : t.campo || 'Quantidade')).join(', ')]);
	const g = def.grafico;
	if (g) partes.push(['Gráfico', `${definicoes.GRAFICOS[g.tipo] || g.tipo} de ${g.campo && campos[g.campo] ? motor.rotuloTotal(g, campos).toLowerCase() : g.campo || 'quantidade'}`]);
	if ((def.colunas || []).length) partes.push(['Colunas', def.colunas.map(nome).join(', ')]);
	let condicoes = 0;
	const contar = (g) => ((g && g.itens) || []).forEach((i) => { if (Array.isArray(i.itens)) contar(i); else condicoes++; });
	contar(def.filtro);
	if (condicoes) partes.push(['Filtro', `${condicoes} ${condicoes === 1 ? 'condição' : 'condições'}`]);
	return partes;
}
const resumo = (def, fonte) => montagem(def, fonte).map(([rotulo, texto]) => `${rotulo}: ${texto}`).join('; ');

const paraLog = (r) => ({
	nome: r.nome, descricao: r.descricao || '', fonte: (fontes.obter(r.fonte) || { nome: r.fonte }).nome, compartilhado: r.compartilhado, ativo: r.ativo,
	definicao: resumo(r.definicao, fontes.obter(r.fonte)),
});
const repetidoNoBanco = (erro) => (erro && (erro.original || erro).code === 'ER_DUP_ENTRY');
const nomeRepetido = (nome) => new definicoes.ErroRelatorio(`Já existe um relatório chamado "${semHtml(nome)}". Escolha outro nome.`);

module.exports.create = rota('salvar o relatório', async (req, res) => {
	await exigir(req, 'novo', 'criar relatórios');
	const dados = await validarCadastro(req);
	let id;
	try {
		[id] = await db_principal.query(`
			INSERT INTO ${TABELA()} (NOME, DESCRICAO, FONTE, DEFINICAO, COMPARTILHADO, ATIVO, USUARIO_ID, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:nome, :descricao, :fonte, :definicao, :compartilhado, :ativo, :usuario, :quando, :quando)`,
		{ replacements: { ...dados, definicao: JSON.stringify(dados.definicao), usuario: usuarioDe(req), quando: agora() }, type: QueryTypes.INSERT });
	} catch (erro) { if (repetidoNoBanco(erro)) throw nomeRepetido(dados.nome); throw erro; }
	await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(dados), descricao: dados.nome });
	res.status(201).json({ message: `Relatório "${semHtml(dados.nome)}" salvo.`, id });
});

module.exports.update = rota('alterar o relatório', async (req, res) => {
	const atual = await lerRelatorio(req, req.params.id);
	await exigir(req, 'alterar', 'alterar relatórios');
	exigirDono(req, atual, 'alterá-lo');
	const dados = await validarCadastro(req, atual);
	try {
		await executar(`UPDATE ${TABELA()} SET NOME = :nome, DESCRICAO = :descricao, FONTE = :fonte, DEFINICAO = :definicao, COMPARTILHADO = :compartilhado,
			ATIVO = :ativo, DATA_ALTERACAO = :quando WHERE ID = :id`, { ...dados, definicao: JSON.stringify(dados.definicao), quando: agora(), id: atual.id });
	} catch (erro) { if (repetidoNoBanco(erro)) throw nomeRepetido(dados.nome); throw erro; }
	await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'A', antes: paraLog(atual), depois: paraLog(dados), descricao: dados.nome });
	res.json({ message: `Relatório "${semHtml(dados.nome)}" alterado.`, id: atual.id });
});

/** Exclui um ou vários (códigos separados por vírgula): se algum não puder, nenhum é excluído. */
module.exports.delete = rota('excluir o relatório', async (req, res) => {
	await exigir(req, 'excluir', 'excluir relatórios');
	const ids = [...new Set(String(req.params.id).split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100);
	if (!ids.length) throw naoEncontrado();
	const registros = [];
	for (const id of ids) registros.push(await lerRelatorio(req, id));
	const deOutros = registros.filter((r) => !podeMexer(req, r));
	if (deOutros.length) throw new Negado(`Nenhum relatório foi excluído. Só quem criou (ou um supervisor) pode excluir: ${deOutros.map((r) => `"${semHtml(r.nome)}"`).join(', ')}.`);
	await executar(`DELETE FROM ${TABELA()} WHERE ID IN (:ids)`, { ids });
	for (const r of registros) await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'E', antes: paraLog(r), descricao: r.nome });
	res.json({ message: registros.length === 1 ? `Relatório "${semHtml(registros[0].nome)}" excluído.` : `${registros.length} relatórios excluídos.` });
});

/** Registro da execução: uma falha aqui nunca derruba o relatório. A prévia só é anotada quando demora ou falha. */
async function anotar(dados) {
	if (dados.previa && dados.situacao === 'CONCLUIDA' && dados.duracao < PREVIA_LENTA_MS) return;
	try {
		await executar(`INSERT INTO ${EXEC()} (RELATORIO_ID, FONTE, USUARIO_ID, INICIO, DURACAO_MS, LINHAS, ORIGEM, SITUACAO)
			VALUES (:relatorio, :fonte, :usuario, :inicio, :duracao, :linhas, :origem, :situacao)`, dados);
		await executar(`DELETE FROM ${EXEC()} WHERE INICIO < DATE_SUB(NOW(), INTERVAL ${DIAS_EXECUCAO} DAY) LIMIT 500`);
	} catch (erro) { console.error('Meus relatórios: falha ao registrar a execução:', erro.message); }
}

/**
 * POST /relatorios_personalizados/executar
 *   { id, respostas: { indice: valor }, periodo: { inicio, fim } }  abre um relatório salvo
 *   { definicao }                                                   testa a montagem (exige 1071.02 ou 1071.03)
 *   modo: 'tela' (até 200 linhas), 'previa' (a da montagem, substituída pela seguinte) ou 'arquivo' (tudo; exige 1071.05)
 */
module.exports.executar = rota('gerar o relatório', async (req, res) => {
	const b = req.body || {};
	const modo = ['previa', 'arquivo'].includes(b.modo) ? b.modo : 'tela';
	if (modo === 'arquivo') await exigir(req, 'exportar', 'exportar relatórios');
	let relatorio = null;
	let crua;
	if (b.definicao) {
		if (!(await pode(req, 'alterar'))) await exigir(req, 'novo', 'montar relatórios');
		crua = typeof b.definicao === 'string' ? lerDefinicao(b.definicao) : b.definicao;
	} else {
		relatorio = await lerRelatorio(req, b.id);
		crua = definicoes.responder(relatorio.definicao, b.respostas, relatorio.definicao.periodo && relatorio.definicao.periodo.perguntar === 'S' ? b.periodo : null);
	}
	const { fonte, acesso, permitido } = await abrirFonte(req, crua.fonte);
	const validado = definicoes.validar(crua, fonte, { permitido, hoje: hoje() });

	const inicio = Date.now();
	const registro = { relatorio: relatorio ? relatorio.id : null, fonte: fonte.chave, usuario: usuarioDe(req), inicio: agora(), origem: modo === 'arquivo' ? 'EXPORTACAO' : 'TELA', previa: modo === 'previa', linhas: 0 };
	try {
		const resultado = await execucao.executar(usuarioDe(req), (consultarBanco) => motor.gerar(validado, fonte, acesso.onde, consultarBanco, { arquivo: modo === 'arquivo' }), {
			previa: modo === 'previa', aoFechar: (cancelar) => res.on('close', () => { if (!res.writableEnded) cancelar(); }),
		});
		const duracao = Date.now() - inicio;
		await anotar({ ...registro, duracao, linhas: resultado.linhas.length || resultado.subtotais.length, situacao: 'CONCLUIDA' });
		res.json({ ...resultado, nome: relatorio ? relatorio.nome : null, aviso: acesso.aviso || null, duracao_ms: duracao });
	} catch (erro) {
		const doUsuario = erro instanceof definicoes.ErroRelatorio;
		if (!doUsuario || erro.status === 503) await anotar({ ...registro, duracao: Date.now() - inicio, situacao: doUsuario ? 'CANCELADA_POR_TEMPO' : 'ERRO' });
		throw erro;
	}
});

module.exports.PERMISSOES = PERMISSOES;
