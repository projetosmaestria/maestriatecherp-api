const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const b = require('../../services/financeiro/baixa/banco');
const { criarTela } = require('./rota_tela');
const gv = require('../../services/vendas/gestao_vendas');

/*
 * Venda e Faturamento > Gestão de Vendas (pasta GESTAOVENDAS do desktop): só a parte HTTP das telas Catálogos, Frotas,
 * Catálogos - Lotes, Configuração de Email e Enviar Email Personalizado. As regras ficam em services/vendas/gestao_vendas.
 *
 *   /gestao_vendas/catalogos       GET lista | GET :id | POST | PUT :id | DELETE :id         (479.01-.04)
 *   /gestao_vendas/frotas          idem                                                       (481.01-.04)
 *   /gestao_vendas/lotes           GET opcoes | GET lista | GET individuais | GET contatos | GET :id | POST | PUT :id |
 *                                  DELETE :id | POST :id/etiquetas (PDF base64)                    (480.01-.07)
 *   /gestao_vendas/modelos         GET opcoes | GET lista | GET :id | POST previa | POST | PUT :id | DELETE :id (484.01-.04)
 *   /gestao_vendas/email           GET opcoes | GET cliente/:id | POST montar | POST enviar    (477.03)
 *   /gestao_vendas/contatos_efetuados  GET opcoes | GET lista | GET relatorio                  (482.05; 482.09 = outros vendedores)
 *   /gestao_vendas/dashboard       GET opcoes | GET resumo | GET carteira | GET cliente/:id     (483.01; 478.01 = outro vendedor,
 *                                  017.83 = outros departamentos, 394.04 = valores)
 */

const { PERMISSOES: P, NOMES_PERMISSOES, CAMINHOS } = gv.tabelas;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; ';
const tela = (chave, acessar, extras = {}) => criarTela({
	nome: `Gestão de Vendas: ${chave}`, caminho: CAMINHO + CAMINHOS[chave], permissoes: P[chave], nomes: NOMES_PERMISSOES, acessar,
	usuarioDaTela: async (codigo, pode) => ({ codigo: Number(codigo) || 0, pode, ...extras }),
});
const telas = {
	catalogos: tela('catalogos', 'consultar os catálogos'),
	frotas: tela('frotas', 'consultar as frotas'),
	lotes: tela('lotes', 'consultar os lotes de catálogos'),
	modelos: tela('modelos', 'consultar os modelos de e-mail'),
	email: tela('email', 'enviar e-mail personalizado'),
	contatos: tela('contatos', 'consultar o relatório de contatos efetuados'),
	dashboard: tela('dashboard', 'acessar o Dashboard da Gestão de Vendas'),
};
const podeDe = (u) => Object.fromEntries(Object.entries(u.pode).map(([k, v]) => [k, Boolean(v)]));

/** Empresas liberadas: lista (null = todas) e a condição para uma coluna. */
async function empresasLiberadas(req) {
	const lista = await filiais.permitidas(req);
	if (lista !== null) return lista;
	return (await b.consultar(`SELECT FILIAL f FROM ${b.PRI()}.empresas ORDER BY FILIAL`)).map((x) => Number(x.f));
}

// ---------------------------------------------------------------- Catálogos e Frotas (mesma forma)

const ROTULOS_SIMPLES = { descricao: 'Descrição', ativo: 'Ativo' };
const logSimples = (r) => (r ? { descricao: r.descricao, ativo: r.ativo ? 'Sim' : 'Não' } : {});

function rotasSimples(chave, servico, { tabela, entidade, logExclusao }) {
	const tl = telas[chave];
	return {
		index: tl.rota(`consultar ${entidade.plural}`, {}, async (req, res, u) => res.json({ ...(await servico.listar(req.query)), pode: podeDe(u) })),
		detalhe: tl.rota(`carregar ${entidade.artigo} ${entidade.nome}`, {}, async (req, res, u) => res.json({ ...(await servico.detalhe(req.params.id)), pode: podeDe(u) })),
		novo: tl.rota(`gravar ${entidade.artigo} ${entidade.nome}`, { exige: 'novo', acao: `incluir ${entidade.plural}` }, async (req, res) => {
			const r = await servico.salvar(null, req.body || {});
			await auditoria.registrar(req, { tabela, entidade: entidade.titulo, registroId: r.depois.id, acao: 'I', antes: {}, depois: logSimples(r.depois), rotulos: ROTULOS_SIMPLES, descricao: `${entidade.titulo} ${r.depois.id} incluíd${entidade.artigo}` });
			res.status(201).json({ ...r.depois, message: `${entidade.titulo} ${r.depois.id} gravad${entidade.artigo}.` });
		}),
		alterar: tl.rota(`gravar ${entidade.artigo} ${entidade.nome}`, { exige: 'alterar', acao: `alterar ${entidade.plural}` }, async (req, res) => {
			const r = await servico.salvar(req.params.id, req.body || {});
			await auditoria.registrar(req, { tabela, entidade: entidade.titulo, registroId: r.depois.id, acao: 'A', antes: logSimples(r.antes), depois: logSimples(r.depois), rotulos: ROTULOS_SIMPLES, descricao: `${entidade.titulo} ${r.depois.id} alterad${entidade.artigo}` });
			res.json({ ...r.depois, message: `${entidade.titulo} alterad${entidade.artigo}.` });
		}),
		excluir: tl.rota(`excluir ${entidade.artigo} ${entidade.nome}`, { exige: 'excluir', acao: `excluir ${entidade.plural}` }, async (req, res) => {
			const r = await servico.excluir(req.params.id);
			await auditoria.registrar(req, { tabela, entidade: entidade.titulo, registroId: r.antes.id, acao: 'E', antes: logSimples(r.antes), depois: {}, rotulos: ROTULOS_SIMPLES, descricao: `${entidade.titulo} ${r.antes.id} excluíd${entidade.artigo}` });
			if (logExclusao) await telas[chave].logsDesktop(req, [logExclusao(r.antes)]);
			res.json({ excluido: r.antes.id, message: `${entidade.titulo} excluíd${entidade.artigo}.` });
		}),
	};
}

module.exports.catalogos = rotasSimples('catalogos', gv.catalogos, {
	tabela: 'catalogos', entidade: { nome: 'catálogo', titulo: 'Catálogo', plural: 'catálogos', artigo: 'o' }, logExclusao: (a) => `CATÁLOGO - Cód.: ${a.id} EXCLUÍDO`,
});
module.exports.frotas = rotasSimples('frotas', gv.frotas, {
	tabela: 'frotas', entidade: { nome: 'frota', titulo: 'Frota', plural: 'frotas', artigo: 'a' },
});

// ---------------------------------------------------------------- Catálogos - Lotes

const tl = telas.lotes;
const ctxLote = (u) => ({ usuario: u.codigo, todos: Boolean(u.pode.todos) });
const logLote = (l, itens) => (l ? { catalogo: `${l.catalogo} - ${l.catalogo_nome}`, vendedor: `${l.usuario} - ${l.usuario_nome}`, clientes: String(itens ?? l.clientes) } : {});
const ROTULOS_LOTE = { catalogo: 'Catálogo', vendedor: 'Vendedor', clientes: 'Clientes/contatos' };

module.exports.lotes = {
	// Os catálogos vão aqui (e não por /catalogos) porque quem monta lotes nem sempre tem a permissão do cadastro de catálogos
	opcoes: tl.rota('carregar as opções', {}, async (req, res, u) => res.json({
		catalogos: (await gv.catalogos.listar({ limit: 500 })).data, gabaritos: gv.etiquetas.opcoesGabaritos(), enderecos: gv.tabelas.ENDERECOS,
		usuario: u.codigo, usuario_nome: (await b.consultar(`SELECT TRIM(NOME) n FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: u.codigo }))[0]?.n || '', pode: podeDe(u),
	})),
	index: tl.rota('consultar os lotes', {}, async (req, res, u) => res.json(await gv.lotes.listar(req.query, ctxLote(u)))),
	individuais: tl.rota('consultar os envios individuais', {}, async (req, res, u) => res.json(await gv.lotes.individuais(req.query, ctxLote(u)))),
	contatos: tl.rota('buscar os contatos', {}, async (req, res) => res.json({ data: await gv.lotes.contatos(req.query) })),
	detalhe: tl.rota('carregar o lote', {}, async (req, res, u) => res.json({ ...(await gv.lotes.detalhe(req.params.id, ctxLote(u))), pode: podeDe(u) })),
	novo: tl.rota('gravar o lote', { exige: 'novo', acao: 'incluir lotes' }, async (req, res, u) => {
		const r = await gv.lotes.salvar(null, req.body || {}, ctxLote(u));
		const depois = await gv.lotes.ler(r.id, { ...ctxLote(u), todos: true });
		await auditoria.registrar(req, { tabela: 'catalogos_lote', entidade: 'Lote de catálogos', registroId: r.id, acao: 'I', antes: {}, depois: logLote(depois, r.total), rotulos: ROTULOS_LOTE, descricao: `Lote de catálogos ${r.id} incluído` });
		res.status(201).json({ id: r.id, message: `Lote ${r.id} gravado com ${r.total} cliente(s)/contato(s).` });
	}),
	alterar: tl.rota('gravar o lote', { exige: 'alterar', acao: 'alterar lotes' }, async (req, res, u) => {
		const r = await gv.lotes.salvar(req.params.id, req.body || {}, ctxLote(u));
		const depois = await gv.lotes.ler(r.id, { ...ctxLote(u), todos: true });
		const antes = r.antes ? logLote(r.antes, r.total - r.entraram + r.sairam) : {};
		await auditoria.registrar(req, { tabela: 'catalogos_lote', entidade: 'Lote de catálogos', registroId: r.id, acao: 'A', antes, depois: logLote(depois, r.total), rotulos: ROTULOS_LOTE, descricao: `Lote de catálogos ${r.id} alterado` });
		res.json({ id: r.id, message: `Lote alterado: ${r.entraram} incluído(s), ${r.sairam} retirado(s).` });
	}),
	excluir: tl.rota('excluir o lote', { exige: 'excluir', acao: 'excluir lotes' }, async (req, res, u) => {
		const r = await gv.lotes.excluir(req.params.id, ctxLote(u));
		await auditoria.registrar(req, { tabela: 'catalogos_lote', entidade: 'Lote de catálogos', registroId: r.antes.id, acao: 'E', antes: logLote(r.antes), depois: {}, rotulos: ROTULOS_LOTE, descricao: `Lote de catálogos ${r.antes.id} excluído` });
		await tl.logsDesktop(req, [`CATÁLOGOS - LOTE - Cód.: ${r.antes.id} EXCLUÍDO`]);
		res.json({ excluido: r.antes.id, message: 'Lote excluído com a lista de clientes.' });
	}),
	etiquetas: tl.rota('gerar as etiquetas', { exige: 'etiquetas', acao: 'imprimir as etiquetas dos lotes' }, async (req, res, u) => {
		const r = await gv.etiquetas.gerar(req.params.id, req.body || {}, ctxLote(u));
		if (r.marcados) {
			await auditoria.registrar(req, { tabela: 'catalogos_lote', entidade: 'Lote de catálogos', registroId: r.lote.id, acao: 'A', antes: { envio: r.lote.envio || 'não enviado' }, depois: { envio: b.agora().data }, rotulos: { envio: 'Envio' }, descricao: `Lote de catálogos ${r.lote.id} marcado como enviado (etiquetas)` });
		}
		// JSON com o PDF em base64: a tela lê os totais e os avisos sem depender de cabeçalhos expostos pelo CORS
		res.json({ lote: r.lote.id, pdf: r.pdf.toString('base64'), etiquetas: r.etiquetas, paginas: r.paginas, marcados: r.marcados, avisos: r.avisos });
	}),
};

// ---------------------------------------------------------------- Configuração Modelo Email

const tm = telas.modelos;
const ctxModelo = async (req) => ({ filiais: await filiais.condicao(req, 'm.LIG_ID_FILIAL'), empresas: await empresasLiberadas(req) });
const ROTULOS_MODELO = { descricao: 'Descrição', empresa: 'Empresa', destinatario: 'Destinatário', formato: 'Formato', configuracao: 'Texto do modelo' };
const logModelo = (m) => (m ? { descricao: m.descricao, empresa: String(m.empresa), destinatario: gv.tabelas.DESTINATARIOS[m.destinatario], formato: gv.tabelas.FORMATOS[m.formato], configuracao: m.configuracao } : {});

async function opcoesEmpresas(req) {
	const lista = await empresasLiberadas(req);
	if (!lista.length) return [];
	const l = await b.consultar(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), NOME_FANTASIA)) nome, TRIM(IFNULL(HOST_EMAIL_FINAN, '')) host FROM ${b.PRI()}.empresas WHERE FILIAL IN (:l) ORDER BY FILIAL`, { l: lista });
	return l.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} - ${e.nome || ''}`, email_configurado: Boolean(e.host) }));
}

module.exports.modelos = {
	opcoes: tm.rota('carregar as opções', {}, async (req, res, u) => res.json({
		empresas: await opcoesEmpresas(req), tags: gv.regrasEmail.TAGS, destinatarios: gv.tabelas.DESTINATARIOS, formatos: gv.tabelas.FORMATOS, pode: podeDe(u),
	})),
	index: tm.rota('consultar os modelos', {}, async (req, res) => res.json(await gv.modelos.listar(req.query, await ctxModelo(req)))),
	detalhe: tm.rota('carregar o modelo', {}, async (req, res, u) => res.json({ ...(await gv.modelos.ler(req.params.id, await ctxModelo(req))), pode: podeDe(u) })),
	previa: tm.rota('montar a prévia', {}, async (req, res) => res.json({
		texto: gv.modelos.previa((req.body || {}).configuracao, b.agora().data), tags_sem_valor: gv.regrasEmail.semValor((req.body || {}).configuracao),
	})),
	novo: tm.rota('gravar o modelo', { exige: 'novo', acao: 'incluir modelos de e-mail' }, async (req, res) => {
		const r = await gv.modelos.salvar(null, req.body || {}, await ctxModelo(req));
		await auditoria.registrar(req, { tabela: 'configuracao_modelo_email', entidade: 'Modelo de e-mail', registroId: r.depois.id, acao: 'I', antes: {}, depois: logModelo(r.depois), rotulos: ROTULOS_MODELO, descricao: `Modelo de e-mail ${r.depois.id} incluído` });
		res.status(201).json({ ...r.depois, message: 'Operação realizada com sucesso!' });
	}),
	alterar: tm.rota('gravar o modelo', { exige: 'alterar', acao: 'alterar modelos de e-mail' }, async (req, res) => {
		const r = await gv.modelos.salvar(req.params.id, req.body || {}, await ctxModelo(req));
		await auditoria.registrar(req, { tabela: 'configuracao_modelo_email', entidade: 'Modelo de e-mail', registroId: r.depois.id, acao: 'A', antes: logModelo(r.antes), depois: logModelo(r.depois), rotulos: ROTULOS_MODELO, descricao: `Modelo de e-mail ${r.depois.id} alterado` });
		res.json({ ...r.depois, message: 'Operação realizada com sucesso!' });
	}),
	excluir: tm.rota('excluir o modelo', { exige: 'excluir', acao: 'excluir modelos de e-mail' }, async (req, res) => {
		const r = await gv.modelos.excluir(req.params.id, await ctxModelo(req));
		await auditoria.registrar(req, { tabela: 'configuracao_modelo_email', entidade: 'Modelo de e-mail', registroId: r.antes.id, acao: 'E', antes: logModelo(r.antes), depois: {}, rotulos: ROTULOS_MODELO, descricao: `Modelo de e-mail ${r.antes.id} excluído` });
		res.json({ excluido: r.antes.id, message: 'Modelo excluído.' });
	}),
};

// ---------------------------------------------------------------- Enviar Email Personalizado

const te = telas.email;
module.exports.email = {
	opcoes: te.rota('carregar as opções', {}, async (req, res) => {
		const ctx = await ctxModelo(req);
		const modelosClientes = await gv.modelos.listar({ destinatario: 'C', limit: 500 }, ctx);
		res.json({ empresas: await opcoesEmpresas(req), modelos: modelosClientes.data, limites: { anexos: gv.tabelas.LIMITES.anexos, anexos_bytes: gv.tabelas.LIMITES.anexosBytes } });
	}),
	cliente: te.rota('carregar o cliente', {}, async (req, res) => res.json(await gv.email.cliente(req.params.id))),
	montar: te.rota('montar o texto do modelo', {}, async (req, res) => res.json(await gv.email.montar(req.body || {}, await ctxModelo(req)))),
	enviar: te.rota('enviar o e-mail', {}, async (req, res, u) => {
		const r = await gv.email.enviar(req.body || {}, await ctxModelo(req));
		// Registro só depois do envio aceito pelo servidor de e-mail (como o desktop)
		await auditoria.logDesktop(req, '6', r.texto_log);
		await gv.email.registrarContato({ cliente: r.cliente.codigo, usuario: u.codigo, texto: r.texto_log });
		res.json({ para: r.para, message: 'Email enviado com sucesso!' });
	}),
};

// ---------------------------------------------------------------- Relatório Contatos Efetuados

const tc = telas.contatos;
const ctxContatos = async (req, u) => ({
	usuario: u.codigo, pode: podeDe(u), filiais: await filiais.condicao(req, 'CN.FILIAL'), filiaisEmpresa: await filiais.condicao(req, 'e.FILIAL'),
});
module.exports.contatos = {
	opcoes: tc.rota('carregar as opções do relatório', {}, async (req, res, u) => res.json(await gv.contatos.opcoes(await ctxContatos(req, u)))),
	index: tc.rota('consultar os contatos efetuados', {}, async (req, res, u) => res.json(await gv.contatos.listar(req.query, await ctxContatos(req, u)))),
	relatorio: tc.rota('gerar o relatório de contatos efetuados', {}, async (req, res, u) => res.json(await gv.contatos.relatorio(req.query, await ctxContatos(req, u)))),
};

// ---------------------------------------------------------------- Dashboard

const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const publico = require('../../databases/sq_publico');
const filtrosCliente = require('../geral/cliente_filtros');
const compras = require('../../utils/compras_cliente');

const td = telas.dashboard;
/** Contexto do dashboard: vendedor e departamento do usuário, permissões, empresas liberadas e o filtro avançado de clientes. */
const ctxDashboard = async (req, u) => {
	const usuario = await gv.dashboard.vendedorDosFiltros({}, { usuario: { codigo: u.codigo }, pode: { vendedores: false, outros_departamentos: true } })
		.catch(() => ({ codigo: u.codigo, departamento: 0 }));
	const liberadas = await filiais.permitidas(req);
	const condicao = (coluna) => (liberadas === null ? '' : liberadas.length ? ` AND ${coluna} IN (${liberadas.join(',')})` : ' AND 1 = 0');
	return {
		usuario: { codigo: u.codigo, departamento: Number(usuario.departamento) || 0 }, pode: podeDe(u), filiais: condicao,
		empresaLiberada: async (codigo) => liberadas === null || liberadas.includes(Number(codigo)),
		avancado: async () => null,
		req,
	};
};
/** Filtro avançado de clientes (o mesmo catálogo de Cadastros > Clientes) compilado para SQL sobre cad_clie. */
async function sqlAvancado(req, definicao) {
	let def = definicao;
	if (typeof def === 'string') def = JSON.parse(def);
	const compilado = compilar(def, filtrosCliente.campos(await compras.contexto(req)), { permitido: await filtrosCliente.permitido(req) });
	return compilado.sql ? sqlComValores(compilado, (v) => publico.escape(v)) : '';
}
const rotaDashboard = (contexto, executar) => td.rota(contexto, {}, async (req, res, u) => {
	try {
		return await executar(req, res, await ctxDashboard(req, u));
	} catch (erro) {
		if (erro instanceof ErroFiltro || erro instanceof SyntaxError) return res.status(422).json({ message: erro instanceof ErroFiltro ? erro.message : 'Filtro avançado inválido.' });
		throw erro;
	}
});
module.exports.dashboard = {
	opcoes: rotaDashboard('carregar as opções do dashboard', async (req, res, ctx) => res.json(await gv.dashboard.opcoes(ctx))),
	resumo: rotaDashboard('carregar o resumo do vendedor', async (req, res, ctx) => res.json(await gv.dashboard.resumo(req.query, ctx))),
	carteira: rotaDashboard('carregar a carteira do vendedor', async (req, res, ctx) => {
		const q = { ...req.query };
		const avancado = q.avancado ? await sqlAvancado(req, q.avancado) : '';
		ctx.avancado = () => avancado;
		res.json(await gv.dashboard.carteira({ ...q, avancado: avancado ? '1' : '' }, ctx));
	}),
	cliente: rotaDashboard('carregar os dados do cliente', async (req, res, ctx) => res.json(await gv.dashboard.cliente(req.params.id, ctx))),
};
