const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosCliente = require('./cliente_filtros');
const compras = require('../../utils/compras_cliente');

/*
 * Clientes > Alterações dinâmicas (TForm_AlteraVendCli do desktop, AlteraVendCli.pas): troca vendedor, tabela de
 * preço padrão, rede/grupo e situação de vários clientes de uma vez.
 *
 *   GET  /cliente/alteracao_dinamica            listagem para escolher os clientes (filtros da barra, filtro
 *                                               avançado de clientes e colunas da tela "clientes_alteracao")
 *   GET  /cliente/alteracao_dinamica/tabelas    busca das tabelas de preço (modal da tela)
 *   GET  /cliente/alteracao_dinamica/rede       outros clientes da rede/grupo com outro vendedor (cadastro de clientes)
 *   POST /cliente/alteracao_dinamica/previa     de → para por cliente, ignorados, clientes da mesma rede e bloqueados
 *   POST /cliente/alteracao_dinamica            efetiva tudo numa transação (tudo ou nada)
 *
 * Filtros de compra (regra única de utils/compras_cliente.js, pelas notas; exigem a 477.01 — e a 477.02 para o
 * vendedor que vê outros vendedores): compras = nunca | sem (sem comprar há compras_dias, padrão 180) |
 * compraram (nos últimos compras_dias) | apos (compraram a partir de compras_data) | nao_apos (compraram antes e
 * não compraram a partir de compras_data; quem nunca comprou fica de fora, como no desktop, sem os defeitos dele).
 * Vindos do dashboard Reativação de clientes: codigos (selecionados) ou reativacao (JSON com os filtros do painel).
 *
 * Corpo da prévia e da efetivação:
 *   { selecao: { codigos: [1, 2] } | { filtros: { texto, vendedor_id, rede_grupo_id, ativo, estado, compras, compras_dias, compras_data, codigos, reativacao, avancado } },
 *     incluir: [codigos da mesma rede aceitos pelo usuário],
 *     alteracoes: { vendedor: { valor: 12 | 0 }, tabela: { valor: 3 }, rede: { valor: 5 | 0 }, ativo: { valor: 'S' | 'N' } } }
 *
 * Permissões: 1012.01 para a tela; por campo 001.03 (todos), 001.14 (vendedor) e 001.35 (rede/grupo); sem 001.18 o
 * vendedor só altera os próprios clientes. Diferente do desktop, grava numa transação única, com auditoria campo a
 * campo por cliente, e só pergunta pelos clientes da mesma rede com o parâmetro ALTERACAO_DINAMICA_VENDEDOR = S.
 */

const LIMITE = 500;
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });

const CAMINHO_001 = 'Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro';
const PERMISSOES = {
	acessar: { codigo: '1012.01', acao: 'usar as alterações dinâmicas de clientes', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 1012 - Alterações dinâmicas de clientes', funcao: 'Acessar/Efetuar' },
	alterar: { codigo: '001.03', acao: 'alterar clientes', caminho: CAMINHO_001, funcao: 'Alterar' },
	vendedor: { codigo: '001.14', acao: 'alterar o vendedor de clientes', caminho: CAMINHO_001, funcao: 'Alterar vendedor' },
	rede: { codigo: '001.35', acao: 'alterar a rede/grupo de clientes', caminho: CAMINHO_001, funcao: 'Alterar/Atualizar Redes/Grupos' },
	carteira: { codigo: '001.18', acao: 'alterar clientes de outros vendedores', caminho: CAMINHO_001, funcao: 'Ver clientes de outros vendedores' },
};

const mensagemPermissao = (p, extra = '') => `Você não tem permissão para ${p.acao}.${extra}<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${p.caminho} &gt; Marcar ${p.funcao} (${p.codigo})</small>`;
const pode = (codigo, req) => helper.verificarPermissao(codigo, req.userId);
const escaparHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Mesma regra da listagem e da alteração de clientes: só o vendedor (TIPO V) sem a permissão fica restrito à carteira
async function acessoTotal(req, codigo) {
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	return !vendedor || req.supervisor === 'S' || await helper.verificarPermissao(codigo, req.userId);
}

function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const TABELA_PADRAO_ID = `COALESCE((SELECT tc.COD_TABELA FROM tabprecos_cliente tc WHERE tc.CLIENTE = cad_clie.CODIGO AND tc.PADRAO = 'S' ORDER BY tc.CODIGO LIMIT 1), NULLIF(cad_clie.COD_TABELA, 0), 0)`;
const TABELA_PADRAO_NOME = `(SELECT TRIM(t.DESCRICAO) FROM tab_precos t WHERE t.CODIGO = ${TABELA_PADRAO_ID})`;

/*
 * Colunas da grid da tela (GET /grid_preferencia/clientes_alteracao). Tipos próprios desenhados no front: cliente,
 * cidade, vendedor, ultima_compra, compra_dias e situacao. Datas e dias seguem a 477.01/477.02 ('-' = cadeado);
 * quantidade de notas e total faturado são os do "Exibir dados de faturamento" do desktop (regra única de compra).
 * `ctx` vem de compras.contexto(req) (sem ele, só para o catálogo da grid).
 */
function colunas(ctx = { verData: true, verOutros: true, userId: 0, filialNf: '' }) {
	const fil = ctx.filialNf || '';
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cliente: { rotulo: 'Cliente', grupo: 'Identificação', tipo: 'cliente', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		cidade: { rotulo: 'Cidade/UF', grupo: 'Contato e endereço', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
		vendedor: { rotulo: 'Vendedor atual', grupo: 'Comercial', tipo: 'vendedor', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		data_atribuicao_vendedor: { rotulo: 'Atribuído ao vendedor em', grupo: 'Comercial', tipo: 'data', padrao: true, dado: 'data_atribuicao_vendedor', ordem: 'data_atribuicao_vendedor' },
		rede_grupo: { rotulo: 'Rede/grupo', grupo: 'Comercial', tipo: 'texto', padrao: true, dado: 'rede_grupo_nome', ordem: 'rede_grupo' },
		tabela_preco: { rotulo: 'Tabela de preço padrão', grupo: 'Comercial', tipo: 'texto', padrao: true, dado: 'tabela_preco_nome', ordem: 'tabela_preco' },
		ultima_compra: { rotulo: 'Última compra', grupo: 'Compras', tipo: 'ultima_compra', padrao: true, dado: 'ultima_compra', ordem: 'ultima_compra' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		doc: { rotulo: 'CPF/CNPJ', grupo: 'Identificação', tipo: 'texto', sql: 'NULLIF(TRIM(cad_clie.CPF), \'\')' },
		bloqueado: { rotulo: 'Bloqueado', grupo: 'Identificação', tipo: 'sn', sql: "IF(cad_clie.BLOQUEADO = 'S', 'S', 'N')" },
		cliente_contato: { rotulo: 'Cliente contato', grupo: 'Comercial', tipo: 'sn', sql: "IF(cad_clie.CLIENTE_CONTATO = 'S', 'S', 'N')" },
		data_recad: { rotulo: 'Recadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('cad_clie.DATA_RECAD') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('cad_clie.DATA_CADASTRO') },
		dias_sem_comprar: { rotulo: 'Dias sem comprar', grupo: 'Compras', tipo: 'compra_dias', sql: compras.comPermissaoData(compras.diasSemComprar('cad_clie.CODIGO', fil), ctx, 'cad_clie.VENDEDOR') },
		qtd_notas: { rotulo: 'Qtd. notas', grupo: 'Compras', tipo: 'numero', sql: compras.quantidade('cad_clie.CODIGO', fil) },
		total_faturado: { rotulo: 'Total faturado', grupo: 'Compras', tipo: 'moeda', sql: compras.valor('cad_clie.CODIGO', fil) },
	};
}

const permitido = async () => () => true;

// Ordenação: campos da listagem base (as colunas com sql ordenam pelo próprio valor)
const ORDENS = {
	codigo: 'cad_clie.CODIGO', nome: 'cad_clie.NOME', cidade: 'cad_clie.CIDADE', vendedor: 'vendedor_nome',
	data_atribuicao_vendedor: 'cad_clie.DATA_ATRIBUICAO_VENDEDOR', rede_grupo: 'rede_grupo_nome', tabela_preco: 'tabela_preco_nome',
	ultima_compra: 'ultima_compra', ativo: 'cad_clie.ATIVO',
};

/**
 * Condição SQL dos filtros (barra + avançado) e da carteira. Lança ErroFiltro com o avançado inválido.
 * Filtros: texto, vendedor_id ('' todos, '0' sem vendedor), rede_grupo_id ('' todas, '0' sem rede), ativo, estado, avancado.
 */
async function condicaoFiltros(req, f = {}) {
	const partes = [];
	const repl = {};
	if (!await acessoTotal(req, PERMISSOES.carteira.codigo)) {
		partes.push('cad_clie.VENDEDOR = :usuario');
		repl.usuario = Number(req.userId) || 0;
	}
	const texto = String(f.texto || '').trim();
	if (texto) {
		const digitos = texto.replace(/[.\-/\s]/g, '');
		if (/^\d{8,14}$/.test(digitos)) {
			partes.push("REPLACE(REPLACE(REPLACE(cad_clie.CPF, '.', ''), '/', ''), '-', '') LIKE :doc");
			repl.doc = `%${digitos}%`;
		} else {
			const termo = texto.replace(/[%_]/g, '\\$&');
			partes.push(`(cad_clie.NOME LIKE :texto OR cad_clie.APELIDO LIKE :texto OR cad_clie.CIDADE LIKE :texto OR cad_clie.CPF LIKE :texto${/^\d+$/.test(texto) ? ' OR cad_clie.CODIGO = :codigoTexto' : ''})`);
			repl.texto = `%${termo}%`;
			repl.codigoTexto = Number(texto) || 0;
		}
	}
	const vendedor = String(f.vendedor_id ?? '').trim();
	if (vendedor !== '') {
		partes.push('cad_clie.VENDEDOR = :vendedorFiltro');
		repl.vendedorFiltro = Number(helper.verificarDecodificarPk(vendedor)) || 0;
	}
	const rede = String(f.rede_grupo_id ?? '').trim();
	if (rede !== '') {
		partes.push('cad_clie.REDE_GRUPO = :redeFiltro');
		repl.redeFiltro = Number(rede) || 0;
	}
	if (['S', 'N'].includes(f.ativo)) {
		partes.push('cad_clie.ATIVO = :ativoFiltro');
		repl.ativoFiltro = f.ativo;
	}
	if (/^[A-Z]{2}$/.test(f.estado || '')) {
		partes.push('cad_clie.ESTADO = :estadoFiltro');
		repl.estadoFiltro = f.estado;
	}
	await condicaoCompras(req, f, partes, repl);
	const codigos = listaCodigos(f.codigos).slice(0, LIMITE * 4);
	if (f.codigos !== undefined && f.codigos !== '') {
		partes.push(codigos.length ? `cad_clie.CODIGO IN (${codigos.join(',')})` : '1 = 0');
	}
	if (f.reativacao) {
		// Mesmos filtros do dashboard Reativação de clientes (o controller de lá monta a condição)
		const reativacao = require('../vendas/clientes_reativacao');
		const cond = await reativacao.condicaoClientes(req, typeof f.reativacao === 'string' ? JSON.parse(f.reativacao) : f.reativacao);
		partes.push(`(${cond.where})`);
		Object.assign(repl, cond.repl);
	}
	if (f.avancado) {
		const compilado = compilar(f.avancado, filtrosCliente.campos(await filtrosCliente.contexto(req)), { permitido: await filtrosCliente.permitido(req) });
		if (compilado.sql) partes.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
	}
	return { where: partes.length ? partes.join(' AND ') : '1 = 1', repl };
}

const MODOS_COMPRA = ['nunca', 'sem', 'compraram', 'apos', 'nao_apos'];

/** Filtro "Compras" da barra (regra única de compra, pelas notas, só nas empresas liberadas). */
async function condicaoCompras(req, f, partes, repl) {
	const modo = String(f.compras || '').trim();
	if (!modo) return;
	if (!MODOS_COMPRA.includes(modo)) throw new ErroFiltro('Filtro de compras inválido.');
	const ctx = await compras.contexto(req);
	if (!compras.podeFiltrarData(ctx)) {
		throw new ErroFiltro(ctx.verData
			? 'Você não tem permissão para filtrar pela última compra de clientes de outros vendedores (477.02 - Visualizar Data da Última Compra, Outros Vendedores).'
			: 'Você não tem permissão para filtrar pela data da última compra (477.01 - Consultar Data da Última Compra).');
	}
	const ultima = compras.ultima('cad_clie.CODIGO', ctx.filialNf);
	const existe = (extra) => `EXISTS (SELECT 1 ${compras.DE(ctx.filialNf)} AND nf.CODIGO_CLI_FOR = cad_clie.CODIGO${extra})`;
	if (modo === 'nunca') { partes.push(`NOT ${existe('')}`); return; }
	if (modo === 'sem' || modo === 'compraram') {
		const dias = parseInt(f.compras_dias, 10);
		const n = Number.isInteger(dias) ? dias : (modo === 'sem' ? 180 : 30);
		if (!(n >= 1 && n <= 36500)) throw new ErroFiltro('Informe a quantidade de dias do filtro de compras (1 a 36500).');
		repl.comprasDias = n;
		partes.push(modo === 'sem' ? `${ultima} < CURDATE() - INTERVAL :comprasDias DAY` : existe(' AND nf.DATA_EMISSAO > CURDATE() - INTERVAL :comprasDias DAY'));
		return;
	}
	const data = String(f.compras_data || '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data))) throw new ErroFiltro('Informe a data do filtro de compras.');
	repl.comprasData = data;
	partes.push(modo === 'apos' ? existe(' AND nf.DATA_EMISSAO >= :comprasData') : `${ultima} < :comprasData`);
}

/** Trecho do SELECT da listagem (sem as colunas extras). */
async function selectBase(req) {
	// Última compra (cadastro): 477.01 para ver a data; 477.02 para a de clientes de outros vendedores (vendedores)
	const ctx = await compras.contexto(req);
	const ve = ctx.verData && ctx.verOutros ? '1 = 1' : ctx.verData ? 'cad_clie.VENDEDOR = :usuarioAtual' : '1 = 0';
	return {
		sql: `SELECT cad_clie.CODIGO codigo, TRIM(cad_clie.NOME) nome, TRIM(cad_clie.APELIDO) apelido, TRIM(cad_clie.CIDADE) cidade, TRIM(cad_clie.ESTADO) estado,
		             cad_clie.ATIVO ativo, cad_clie.VENDEDOR vendedor_id, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome,
		             ${dataSql('cad_clie.DATA_ATRIBUICAO_VENDEDOR')} data_atribuicao_vendedor,
		             cad_clie.REDE_GRUPO rede_grupo_id, TRIM(r.NOME) rede_grupo_nome, ${TABELA_PADRAO_NOME} tabela_preco_nome,
		             IF(${ve}, ${dataSql('cad_clie.ULTIMA_COMPRA')}, NULL) ultima_compra,
		             IF(${ve}, 'N', 'S') ultima_compra_bloqueada`,
		from: `FROM cad_clie
		  LEFT JOIN cad_vend v ON v.CODIGO = cad_clie.VENDEDOR AND cad_clie.VENDEDOR > 0
		  LEFT JOIN redes_grupos r ON r.CODIGO = cad_clie.REDE_GRUPO AND cad_clie.REDE_GRUPO > 0`,
		repl: { usuarioAtual: Number(req.userId) || 0 },
	};
}

async function exigirAcesso(req, res) {
	if (await pode(PERMISSOES.acessar.codigo, req)) return true;
	res.status(403).json({ message: mensagemPermissao(PERMISSOES.acessar) });
	return false;
}

function erroFiltro(res, erro) {
	if (erro instanceof ErroFiltro) {
		res.status(422).json({ message: erro.message, erros: [erro.message] });
		return true;
	}
	return false;
}

/** GET /cliente/alteracao_dinamica — listagem do passo 1 (offset, limit, ordem, colunas, somente_total e filtros). */
async function index(req, res) {
	try {
		if (!await exigirAcesso(req, res)) return;
		const q = req.query;
		let condicao;
		try {
			condicao = await condicaoFiltros(req, q);
		} catch (erro) {
			if (erroFiltro(res, erro)) return;
			throw erro;
		}
		const base = await selectBase(req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cad_clie WHERE ${condicao.where}`, condicao.repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = colunas(await compras.contexto(req));
		const escolhidas = colunasGrid.colunasValidas(catalogo, q.colunas || colunasGrid.colunasPadrao(catalogo));
		let campo = 'nome';
		let direcao = 'ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida) {
				campo = pedida.campo;
				direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			}
		} catch (e) { /* ordem inválida: padrão */ }
		const ordem = ORDENS[campo] || colunasGrid.ordemDa(catalogo, escolhidas, campo) || 'cad_clie.NOME';
		const limit = Number(q.limit) === -1 ? 100000 : Math.min(Math.max(Number(q.limit) || 25, 1), 1000);
		const offset = Math.max(Number(q.offset) || 0, 0);
		const linhas = await consultar(`${base.sql}${colunasGrid.selectExtra(catalogo, escolhidas)} ${base.from}
			WHERE ${condicao.where} ORDER BY ${ordem} ${direcao}, cad_clie.CODIGO LIMIT ${offset}, ${limit}`, { ...condicao.repl, ...base.repl });
		res.json({ total: Number(total), data: linhas.map((l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo), vendedor_id: helper.verificarCodificarPk(l.vendedor_id) })) });
	} catch (erro) {
		console.error('Alteração dinâmica de clientes (listagem):', erro);
		res.status(500).json({ message: 'Erro ao carregar os clientes.' });
	}
}

/** GET /cliente/alteracao_dinamica/tabelas?texto=&ativo=&offset=&limit= — tabelas de preço para o modal de busca. */
async function tabelas(req, res) {
	try {
		const texto = String(req.query.texto || '').trim();
		const partes = ["TRIM(DESCRICAO) <> ''"];
		const repl = {};
		if (texto) {
			partes.push(`(DESCRICAO LIKE :texto${/^\d+$/.test(texto) ? ' OR CODIGO = :codigo' : ''})`);
			repl.texto = `%${texto.replace(/[%_]/g, '\\$&')}%`;
			repl.codigo = Number(texto) || 0;
		}
		if (['S', 'N'].includes(req.query.ativo)) {
			partes.push('ATIVO = :ativo');
			repl.ativo = req.query.ativo;
		}
		const where = partes.join(' AND ');
		const limit = Number(req.query.limit) === -1 ? 1000 : Math.min(Math.max(Number(req.query.limit) || 20, 1), 1000);
		const offset = Math.max(Number(req.query.offset) || 0, 0);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM tab_precos WHERE ${where}`, repl);
		const data = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, ATIVO ativo, PADRAO padrao,
			(SELECT COUNT(*) FROM tabprecos_cliente tc WHERE tc.COD_TABELA = tab_precos.CODIGO) clientes
			FROM tab_precos WHERE ${where} ORDER BY DESCRICAO LIMIT ${offset}, ${limit}`, repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.error('Alteração dinâmica de clientes (tabelas):', erro);
		res.status(500).json({ message: 'Erro ao carregar as tabelas de preço.' });
	}
}

/**
 * GET /cliente/alteracao_dinamica/rede?rede=&cliente=&vendedor= — quantos outros clientes da rede/grupo têm vendedor
 * diferente do novo (o cadastro de clientes só pergunta se troca "a rede toda" quando há algum).
 */
async function outrosDaRede(req, res) {
	try {
		const rede = Number(req.query.rede) || 0;
		if (!rede) return res.json({ total: 0 });
		const [{ total }] = await consultar('SELECT COUNT(*) total FROM cad_clie WHERE REDE_GRUPO = :rede AND CODIGO <> :cliente AND VENDEDOR <> :vendedor', {
			rede, cliente: Number(helper.verificarDecodificarPk(req.query.cliente)) || 0, vendedor: Number(helper.verificarDecodificarPk(req.query.vendedor)) || 0,
		});
		res.json({ total: Number(total) });
	} catch (erro) {
		console.error('Alteração dinâmica de clientes (rede):', erro);
		res.status(500).json({ message: 'Erro ao consultar os clientes da rede/grupo.' });
	}
}

/* ------------------------------------------------------------------ prévia e efetivação */

const nomeCliente = (c) => (/[\p{L}\p{N}]/u.test(String(c.apelido || '')) ? String(c.apelido).trim() : String(c.nome || '').trim());

/** Valida o corpo e lê os valores novos. Devolve { problemas, alteracoes, novos } (novos: nomes para a tela). */
async function lerAlteracoes(body) {
	const a = body.alteracoes || {};
	const problemas = [];
	const alteracoes = {};
	const novos = {};
	const temValor = (campo) => a[campo] && a[campo].valor !== undefined && a[campo].valor !== null && a[campo].valor !== '';

	if (temValor('vendedor')) {
		const valor = Number(helper.verificarDecodificarPk(a.vendedor.valor));
		if (!Number.isInteger(valor) || valor < 0) problemas.push('Vendedor inválido.');
		else if (valor > 0) {
			const [v] = await consultar("SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome, ATIVO ativo FROM cad_vend WHERE CODIGO = :c", { c: valor });
			if (!v) problemas.push(`Vendedor ${valor} não encontrado.`);
			else if (v.ativo === 'N') problemas.push(`O vendedor ${valor} - ${v.nome} está inativo.`);
			else { alteracoes.vendedor = valor; novos.vendedor = `${v.nome} (${valor})`; }
		} else { alteracoes.vendedor = 0; novos.vendedor = 'Sem vendedor'; }
	}
	if (temValor('rede')) {
		const valor = Number(a.rede.valor);
		if (!Number.isInteger(valor) || valor < 0) problemas.push('Rede/grupo inválida.');
		else if (valor > 0) {
			const [r] = await consultar('SELECT CODIGO codigo, TRIM(NOME) nome, ATIVO ativo FROM redes_grupos WHERE CODIGO = :c', { c: valor });
			if (!r) problemas.push(`Rede/grupo ${valor} não encontrada.`);
			else if (r.ativo === 'N') problemas.push(`A rede/grupo ${valor} - ${r.nome} está inativa.`);
			else { alteracoes.rede = valor; novos.rede = `${r.nome} (${valor})`; }
		} else { alteracoes.rede = 0; novos.rede = 'Sem rede/grupo'; }
	}
	if (temValor('tabela')) {
		const valor = Number(a.tabela.valor);
		if (!Number.isInteger(valor) || valor <= 0) problemas.push('Tabela de preço inválida.');
		else {
			const [t] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) nome, ATIVO ativo FROM tab_precos WHERE CODIGO = :c', { c: valor });
			if (!t) problemas.push(`Tabela de preço ${valor} não encontrada.`);
			else if (t.ativo !== 'S') problemas.push(`A tabela de preço ${valor} - ${t.nome} está inativa; só tabelas ativas podem ser atribuídas.`);
			else { alteracoes.tabela = valor; novos.tabela = `${t.nome} (${valor})`; }
		}
	}
	if (temValor('ativo')) {
		const valor = String(a.ativo.valor).toUpperCase();
		if (!['S', 'N'].includes(valor)) problemas.push('Situação inválida: use Ativo ou Inativo.');
		else { alteracoes.ativo = valor; novos.ativo = valor === 'S' ? 'Ativo' : 'Inativo'; }
	}
	if (!problemas.length && !Object.keys(alteracoes).length) problemas.push('Escolha ao menos um campo para alterar (vendedor, tabela de preço, rede/grupo ou situação).');
	return { problemas, alteracoes, novos };
}

/** Permissões dos campos escolhidos (403 com o caminho da primeira que faltar). */
async function conferirPermissoesCampos(req, alteracoes) {
	if (!await pode(PERMISSOES.alterar.codigo, req)) return mensagemPermissao(PERMISSOES.alterar);
	if (alteracoes.vendedor !== undefined && !await pode(PERMISSOES.vendedor.codigo, req)) return mensagemPermissao(PERMISSOES.vendedor);
	if (alteracoes.rede !== undefined && !await pode(PERMISSOES.rede.codigo, req)) return mensagemPermissao(PERMISSOES.rede);
	return null;
}

const listaCodigos = (lista) => [...new Set((Array.isArray(lista) ? lista : String(lista || '').split(','))
	.map((c) => Number(helper.verificarDecodificarPk(c))).filter((c) => Number.isInteger(c) && c > 0))];

/** Códigos escolhidos (selecionados ou todos os filtrados) mais os incluídos da mesma rede. */
async function resolverSelecao(req, body) {
	const selecao = body.selecao || {};
	let codigos;
	if (selecao.filtros) {
		const condicao = await condicaoFiltros(req, selecao.filtros);
		codigos = (await consultar(`SELECT CODIGO codigo FROM cad_clie WHERE ${condicao.where} ORDER BY CODIGO LIMIT ${LIMITE * 4 + 1}`, condicao.repl)).map((l) => Number(l.codigo));
	} else {
		codigos = listaCodigos(selecao.codigos).slice(0, LIMITE * 4 + 1);
	}
	const incluidos = listaCodigos(body.incluir).filter((c) => !codigos.includes(c));
	return { codigos: [...codigos, ...incluidos], incluidos };
}

// Estado atual dos clientes (dentro da transação na efetivação, com trava das linhas)
async function lerClientes(codigos, transaction) {
	if (!codigos.length) return [];
	return consultar(`
		SELECT cad_clie.CODIGO codigo, TRIM(cad_clie.NOME) nome, TRIM(cad_clie.APELIDO) apelido, TRIM(cad_clie.CIDADE) cidade, TRIM(cad_clie.ESTADO) estado,
		       cad_clie.VENDEDOR vendedor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome,
		       cad_clie.REDE_GRUPO rede, TRIM(r.NOME) rede_nome, cad_clie.ATIVO ativo, cad_clie.COD_TABELA cod_tabela,
		       ${TABELA_PADRAO_ID} tabela, ${TABELA_PADRAO_NOME} tabela_nome
		  FROM cad_clie
		  LEFT JOIN cad_vend v ON v.CODIGO = cad_clie.VENDEDOR AND cad_clie.VENDEDOR > 0
		  LEFT JOIN redes_grupos r ON r.CODIGO = cad_clie.REDE_GRUPO AND cad_clie.REDE_GRUPO > 0
		 WHERE cad_clie.CODIGO IN (:codigos) ORDER BY cad_clie.NOME, cad_clie.CODIGO${transaction ? ' FOR UPDATE' : ''}`, { codigos }, transaction);
}

const rotuloVendedor = (c) => (Number(c.vendedor) ? `${c.vendedor_nome || 'Vendedor'} (${c.vendedor})` : 'Sem vendedor');
const rotuloRede = (c) => (Number(c.rede) ? `${c.rede_nome || 'Rede'} (${c.rede})` : 'Sem rede/grupo');
const rotuloTabela = (c) => (Number(c.tabela) ? `${c.tabela_nome || 'Tabela'} (${c.tabela})` : 'Sem tabela padrão');

/** Mudanças de um cliente: [{ campo, rotulo, de, para }] — vazio quando já está com os valores novos. */
function mudancasDo(c, alteracoes, novos) {
	const lista = [];
	if (alteracoes.vendedor !== undefined && Number(c.vendedor) !== alteracoes.vendedor) lista.push({ campo: 'vendedor', rotulo: 'Vendedor', de: rotuloVendedor(c), para: novos.vendedor });
	if (alteracoes.tabela !== undefined && (Number(c.tabela) !== alteracoes.tabela || Number(c.cod_tabela) !== alteracoes.tabela)) lista.push({ campo: 'tabela', rotulo: 'Tabela de preço padrão', de: rotuloTabela(c), para: novos.tabela });
	if (alteracoes.rede !== undefined && Number(c.rede) !== alteracoes.rede) lista.push({ campo: 'rede', rotulo: 'Rede/grupo', de: rotuloRede(c), para: novos.rede });
	if (alteracoes.ativo !== undefined && c.ativo !== alteracoes.ativo) lista.push({ campo: 'ativo', rotulo: 'Situação', de: c.ativo === 'N' ? 'Inativo' : 'Ativo', para: novos.ativo });
	return lista;
}

/**
 * Monta tudo o que a prévia e a efetivação precisam. Devolve { status, message } em caso de recusa ou
 * { clientes, itens, alterar, ignorados, bloqueados, rede, novos, alteracoes, regras }.
 */
async function analisar(req, body, transaction) {
	const { problemas, alteracoes, novos } = await lerAlteracoes(body);
	if (problemas.length) return { status: 422, message: problemas.join(' '), erros: problemas };
	const negado = await conferirPermissoesCampos(req, alteracoes);
	if (negado) return { status: 403, message: negado };

	let selecao;
	try {
		selecao = await resolverSelecao(req, body);
	} catch (erro) {
		if (erro instanceof ErroFiltro) return { status: 422, message: erro.message, erros: [erro.message] };
		throw erro;
	}
	if (!selecao.codigos.length) return { status: 422, message: 'Selecione ao menos um cliente.', erros: ['Selecione ao menos um cliente.'] };
	if (selecao.codigos.length > LIMITE) {
		const msg = `A alteração dinâmica atende até ${LIMITE} clientes por vez e a seleção tem ${selecao.codigos.length > LIMITE * 4 ? 'mais de ' + (LIMITE * 4) : selecao.codigos.length}. Refine os filtros (por exemplo, por vendedor, rede/grupo ou UF) e faça em mais de uma etapa.`;
		return { status: 422, message: msg, erros: [msg] };
	}
	const clientes = await lerClientes(selecao.codigos, transaction);
	const encontrados = new Set(clientes.map((c) => Number(c.codigo)));
	const faltando = selecao.codigos.filter((c) => !encontrados.has(c));
	if (faltando.length) {
		const msg = `Cliente(s) não encontrado(s): ${faltando.slice(0, 20).join(', ')}${faltando.length > 20 ? '…' : ''}. Eles podem ter sido excluídos; atualize a lista.`;
		return { status: 422, message: msg, erros: [msg] };
	}

	// Carteira (001.18): sem ela, só os clientes do próprio usuário
	const usuario = Number(req.userId) || 0;
	const bloqueados = await acessoTotal(req, PERMISSOES.carteira.codigo) ? [] : clientes.filter((c) => Number(c.vendedor) !== usuario);
	const codigosBloqueados = new Set(bloqueados.map((c) => Number(c.codigo)));

	const itens = clientes.map((c) => {
		const mudancas = mudancasDo(c, alteracoes, novos);
		return {
			codigo: Number(c.codigo), nome: c.nome, apelido: c.apelido, titulo: nomeCliente(c), cidade: [c.cidade, c.estado].filter(Boolean).join(' - '),
			incluido_rede: selecao.incluidos.includes(Number(c.codigo)), bloqueado: codigosBloqueados.has(Number(c.codigo)), ignorado: !mudancas.length, mudancas,
		};
	});

	// Clientes da mesma rede/grupo fora da seleção com outro vendedor (só com o parâmetro ALTERACAO_DINAMICA_VENDEDOR = S)
	const regras = await parametrosCliente.regras();
	let rede = { ativo: regras.alteracao_dinamica_vendedor, total: 0, clientes: [] };
	if (alteracoes.vendedor !== undefined && regras.alteracao_dinamica_vendedor) {
		const redes = [...new Set(clientes.map((c) => Number(c.rede)).filter(Boolean))];
		if (redes.length) {
			const repl = { redes, codigos: selecao.codigos, vendedor: alteracoes.vendedor };
			const filtro = 'c.REDE_GRUPO IN (:redes) AND c.CODIGO NOT IN (:codigos) AND c.VENDEDOR <> :vendedor';
			const [{ total }] = await consultar(`SELECT COUNT(*) total FROM cad_clie c WHERE ${filtro}`, repl, transaction);
			const lista = await consultar(`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, TRIM(c.APELIDO) apelido, TRIM(c.CIDADE) cidade, TRIM(c.ESTADO) estado,
				TRIM(r.NOME) rede_nome, c.VENDEDOR vendedor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome
				FROM cad_clie c LEFT JOIN redes_grupos r ON r.CODIGO = c.REDE_GRUPO LEFT JOIN cad_vend v ON v.CODIGO = c.VENDEDOR AND c.VENDEDOR > 0
				WHERE ${filtro} ORDER BY r.NOME, c.NOME LIMIT ${LIMITE}`, repl, transaction);
			rede = {
				ativo: true, total: Number(total),
				clientes: lista.map((c) => ({ codigo: Number(c.codigo), titulo: nomeCliente(c), nome: c.nome, cidade: [c.cidade, c.estado].filter(Boolean).join(' - '), rede: c.rede_nome || '', vendedor: rotuloVendedor(c) })),
			};
		}
	}

	const alterar = itens.filter((i) => !i.ignorado).length;
	return { clientes, itens, alterar, ignorados: itens.length - alterar, bloqueados, rede, novos, alteracoes, regras };
}

/** POST /cliente/alteracao_dinamica/previa — { ..., offset, limit } → resumo e lista paginada de → para. */
async function previa(req, res) {
	try {
		if (!await exigirAcesso(req, res)) return;
		const body = req.body || {};
		const r = await analisar(req, body);
		if (r.status) return res.status(r.status).json({ message: r.message, erros: r.erros });
		const offset = Math.max(Number(body.offset) || 0, 0);
		const limit = Number(body.limit) === -1 ? LIMITE : Math.min(Math.max(Number(body.limit) || 25, 1), LIMITE);
		// Os que mudam primeiro; depois os que já estão com o valor novo
		const ordenados = [...r.itens.filter((i) => !i.ignorado), ...r.itens.filter((i) => i.ignorado)];
		const somente = body.somente === 'alterar' ? ordenados.filter((i) => !i.ignorado) : ordenados;
		res.json({
			total: r.itens.length, alterar: r.alterar, ignorados: r.ignorados, limite: LIMITE,
			novos: r.novos,
			bloqueados: r.bloqueados.map((c) => ({ codigo: Number(c.codigo), titulo: nomeCliente(c), vendedor: rotuloVendedor(c) })),
			rede: r.rede,
			itens: somente.slice(offset, offset + limit), total_itens: somente.length,
		});
	} catch (erro) {
		console.error('Alteração dinâmica de clientes (prévia):', erro);
		res.status(500).json({ message: 'Erro ao montar a prévia da alteração.' });
	}
}

// Tabelas de preço de cada cliente no formato do log do cadastro ("Varejo (padrão), Atacado")
async function tabelasDosClientes(codigos) {
	if (!codigos.length) return new Map();
	const linhas = await consultar(`SELECT tc.CLIENTE cliente, tc.COD_TABELA codigo, tc.PADRAO padrao, TRIM(t.DESCRICAO) descricao
		FROM tabprecos_cliente tc LEFT JOIN tab_precos t ON t.CODIGO = tc.COD_TABELA WHERE tc.CLIENTE IN (:codigos) ORDER BY tc.CODIGO`, { codigos });
	const mapa = new Map();
	linhas.forEach((l) => {
		const lista = mapa.get(Number(l.cliente)) || [];
		lista.push(`${l.descricao || l.codigo}${l.padrao === 'S' ? ' (padrão)' : ''}`);
		mapa.set(Number(l.cliente), lista);
	});
	return new Map([...mapa].map(([k, v]) => [k, v.join(', ')]));
}

// Rótulos iguais aos do log do cadastro de clientes (controllers/geral/cliente.js)
const ROTULOS = { vendedor_id: 'Vendedor', rede_grupo_id: 'Rede/grupo', tabelas: 'Tabelas de preço', ativo: 'Situação' };
const paraLog = (c, tabelasTexto) => ({
	vendedor_id: Number(c.vendedor) ? `${c.vendedor_nome || ''} (${c.vendedor})` : '',
	rede_grupo_id: Number(c.rede) ? `${c.rede_nome || ''} (${c.rede})` : '',
	tabelas: tabelasTexto || '',
	ativo: c.ativo === 'N' ? 'Inativo' : 'Ativo',
});

/** POST /cliente/alteracao_dinamica — efetiva numa transação única. */
async function efetivar(req, res) {
	try {
		if (!await exigirAcesso(req, res)) return;
		const body = req.body || {};
		const data = hoje();
		let resultado;
		let antesTabelas = new Map();
		try {
			resultado = await publico.transaction(async (transaction) => {
				const r = await analisar(req, body, transaction);
				if (r.status) throw Object.assign(new Error(r.message), { recusa: r });
				if (r.bloqueados.length) {
					const lista = r.bloqueados.slice(0, 30).map((c) => `${c.codigo} - ${escaparHtml(nomeCliente(c))} (${escaparHtml(rotuloVendedor(c))})`).join('<br>');
					const extra = `<br><br>Clientes de outros vendedores na seleção (${r.bloqueados.length}):<br>${lista}${r.bloqueados.length > 30 ? '<br>…' : ''}<br><br>Desmarque-os ou peça a liberação.`;
					throw Object.assign(new Error('carteira'), { recusa: { status: 403, message: mensagemPermissao(PERMISSOES.carteira, extra) } });
				}
				const porCampo = (campo) => r.itens.filter((i) => i.mudancas.some((m) => m.campo === campo)).map((i) => i.codigo);
				const mudou = { vendedor: porCampo('vendedor'), tabela: porCampo('tabela'), rede: porCampo('rede'), ativo: porCampo('ativo') };
				const alterados = r.itens.filter((i) => !i.ignorado).map((i) => i.codigo);
				if (mudou.tabela.length) antesTabelas = await tabelasDosClientes(mudou.tabela);

				// Só as colunas alteradas, mais DATA_RECAD (como o desktop)
				if (mudou.vendedor.length) {
					await executar('UPDATE cad_clie SET VENDEDOR = :v, DATA_ATRIBUICAO_VENDEDOR = :data, DATA_RECAD = :data WHERE CODIGO IN (:c)', { v: r.alteracoes.vendedor, data, c: mudou.vendedor }, transaction);
					const porCodigo = new Map(r.clientes.map((c) => [Number(c.codigo), c]));
					const historico = mudou.vendedor.map((codigo) => [codigo, r.alteracoes.vendedor,
						`VENDEDOR ${Number(porCodigo.get(codigo).vendedor) || 0} ALTERADO PARA O VENDEDOR ${r.alteracoes.vendedor} NA ALTERAÇÃO DINÂMICA DE CLIENTES (MaestriaTech)`,
						Number(req.userId) || 0]);
					await executar(`INSERT INTO historico_vendedor_cliente (CLIENTE_ID, VENDEDOR_ID, OBSERVACAO, DATA, USUARIO_ALTERACAO_ID) VALUES ${historico.map(() => '(?, ?, ?, NOW(), ?)').join(', ')}`,
						historico.flat(), transaction);
				}
				if (mudou.rede.length) {
					await executar('UPDATE cad_clie SET REDE_GRUPO = :r, DATA_RECAD = :data WHERE CODIGO IN (:c)', { r: r.alteracoes.rede, data, c: mudou.rede }, transaction);
				}
				if (mudou.tabela.length) {
					// Regra do desktop: a nova vira a única padrão do cliente (incluída se ainda não estava vinculada) e vai para COD_TABELA
					await executar("UPDATE tabprecos_cliente SET PADRAO = 'N' WHERE CLIENTE IN (:c) AND COD_TABELA <> :t", { c: mudou.tabela, t: r.alteracoes.tabela }, transaction);
					await executar(`INSERT INTO tabprecos_cliente (CLIENTE, COD_TABELA, PADRAO) VALUES ${mudou.tabela.map(() => "(?, ?, 'S')").join(', ')} ON DUPLICATE KEY UPDATE PADRAO = 'S'`,
						mudou.tabela.flatMap((c) => [c, r.alteracoes.tabela]), transaction);
					await executar('UPDATE cad_clie SET COD_TABELA = :t, DATA_RECAD = :data WHERE CODIGO IN (:c)', { t: r.alteracoes.tabela, data, c: mudou.tabela }, transaction);
				}
				if (mudou.ativo.length) {
					await executar('UPDATE cad_clie SET ATIVO = :a, DATA_RECAD = :data WHERE CODIGO IN (:c)', { a: r.alteracoes.ativo, data, c: mudou.ativo }, transaction);
				}
				return { ...r, mudou, alterados };
			});
		} catch (erro) {
			if (erro.recusa) return res.status(erro.recusa.status).json({ message: erro.recusa.message, erros: erro.recusa.erros });
			throw erro;
		}

		// Auditoria depois do commit (banco xlog): campo a campo por cliente, com os rótulos do cadastro
		if (resultado.alterados.length) {
			const depois = new Map((await lerClientes(resultado.alterados)).map((c) => [Number(c.codigo), c]));
			const depoisTabelas = resultado.mudou.tabela.length ? await tabelasDosClientes(resultado.mudou.tabela) : new Map();
			const ignorar = resultado.mudou.tabela.length ? [] : ['tabelas'];
			for (const antes of resultado.clientes.filter((c) => resultado.alterados.includes(Number(c.codigo)))) {
				const codigo = Number(antes.codigo);
				await auditoria.registrar(req, {
					tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'A', descricao: nomeCliente(antes), rotulos: ROTULOS, ignorar,
					antes: paraLog(antes, antesTabelas.get(codigo)), depois: paraLog(depois.get(codigo) || antes, depoisTabelas.get(codigo)),
				});
			}
			// Resumo para o log do desktop, como as linhas que ele grava nesta rotina
			const resumo = [];
			if (resultado.mudou.vendedor.length) resumo.push(`VENDEDORES - Vendedor Cód.: ${resultado.alteracoes.vendedor} (${resultado.mudou.vendedor.length} cliente(s))`);
			if (resultado.mudou.rede.length) resumo.push(`REDE/GRUPO - Novo rede/grupo Cód.: ${resultado.alteracoes.rede} (${resultado.mudou.rede.length} cliente(s))`);
			if (resultado.mudou.tabela.length) resumo.push(`TABELAS DE PREÇO - Tabela Cód.: ${resultado.alteracoes.tabela} (${resultado.mudou.tabela.length} cliente(s))`);
			if (resultado.mudou.ativo.length) resumo.push(`SITUAÇÃO - ${resultado.alteracoes.ativo === 'S' ? 'ATIVO' : 'INATIVO'} (${resultado.mudou.ativo.length} cliente(s))`);
			for (const linha of resumo) await auditoria.logDesktop(req, 'A', `[cad_clie] ALTERAÇÃO MÚLTIPLA DE ${linha} - ALTERAÇÃO DINÂMICA DE CLIENTES (MaestriaTech)`.slice(0, 5000));
			// Mercos: como AlteraVendCli.pas, o vendedor (com o vínculo anterior) e as tabelas vão para a fila; a situação, no cliente
			const mercos = require('../../services/integracao/mercos/enfileirar');
			const anteriores = new Map(resultado.clientes.map((c) => [Number(c.codigo), Number(c.vendedor) || 0]));
			for (const codigo of resultado.mudou.vendedor) {
				await mercos.aoGravarCliente(codigo, { vendedorAnterior: anteriores.get(Number(codigo)) || 0, vendedorNovo: Number(resultado.alteracoes.vendedor) || 0 });
			}
			if (resultado.mudou.tabela.length) await mercos.aoGravar('TABELA_PRECO_CLIENTE', resultado.mudou.tabela);
			if (resultado.mudou.ativo.length) await mercos.aoGravar('CLIENTE', resultado.mudou.ativo);
		}

		const alterados = resultado.alterados.length;
		res.json({
			message: alterados ? `${alterados} cliente(s) alterado(s)${resultado.ignorados ? `; ${resultado.ignorados} já estava(m) com o valor novo e foi(ram) ignorado(s)` : ''}.` : 'Nenhum cliente precisou ser alterado: todos já estavam com os valores novos.',
			alterados, ignorados: resultado.ignorados, total: resultado.itens.length,
			por_campo: Object.fromEntries(Object.entries(resultado.mudou).map(([k, v]) => [k, v.length])),
		});
	} catch (erro) {
		console.error('Alteração dinâmica de clientes (efetivar):', erro);
		res.status(500).json({ message: 'Erro ao gravar a alteração. Nada foi alterado; tente novamente.' });
	}
}

module.exports = { colunas, permitido, condicaoFiltros, index, tabelas, outrosDaRede, previa, efetivar, LIMITE };
