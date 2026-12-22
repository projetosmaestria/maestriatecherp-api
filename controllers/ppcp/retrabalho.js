const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { mensagem } = require('../../middlewares/permissao_ppcp');
const servico = require('../../services/ppcp/retrabalho');
const importacao = require('../../services/ppcp/retrabalho_importacao');
const filtros = require('./retrabalho_filtros');
const termo = require('../../services/ppcp/retrabalho_termo');

/*
 * PPCP > Retrabalhos (permissão 1048; docs/retrabalhos/decisoes.md). Regras e consultas em services/ppcp/retrabalho.js.
 *   GET    /retrabalho                       listagem (1048.01; sem paginação = exportação, 1048.05)
 *   GET    /retrabalho/filtros               catálogo do filtro avançado e das colunas (1048.01)
 *   GET    /retrabalho/analise               totais e custos dos filtrados (1048.05)
 *   GET    /retrabalho/pedidos               busca de pedidos para o vínculo (1048.02 ou 1048.03)
 *   GET    /retrabalho/vinculo               pedido/OP para preencher a tela (1048.02 ou 1048.03)
 *   GET    /retrabalho/:id, /:id/resumo, /:id/custos, /:id/anexos, /anexo/:anexoId   (1048.01)
 *   POST   /retrabalho (1048.02) · PUT /retrabalho/:id (1048.03) · PUT /retrabalho/:id/situacao (1048.08) · DELETE /retrabalho?ids= (1048.04)
 *   Situação só com 1048.08 (Alterar situação): sem ela, a inclusão grava sempre Aberto e a alteração não muda a situação (403).
 *   GET    /retrabalho/:id/engenharia (1048.06): produto e subprodutos, para escolher de qual é a OP de retrabalho
 *   POST   /retrabalho/:id/gerar_op (1048.06) · POST /retrabalho/importar (1048.07)
 *   POST   /retrabalho/:id/anexos (1048.02 ou 1048.03) · DELETE /retrabalho/anexo/:anexoId (1048.03)
 *   Termo de entrega (services/ppcp/retrabalho_termo.js): GET /retrabalho/:id/termos e GET /retrabalho/termo/:termoId/pdf
 *   (1048.01) · POST /retrabalho/:id/termo, POST /retrabalho/termo/:termoId/reenviar, .../assinado e .../confirmar (1048.09)
 * Erros: 403 com o caminho da permissão, 404 (não existe ou empresa não liberada), 409 (exclusão bloqueada),
 * 422 { message, erros: [...] }.
 */

const LOG = { tabela: 'retrabalho', entidade: 'Retrabalho', rotulos: servico.ROTULOS };

const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);
const negar = (res, codigo) => res.status(403).json({ success: false, message: mensagem(codigo), permissao: codigo });
const idDe = (v) => servico.inteiro(helper.verificarDecodificarPk(v));

function falha(res, erro, contexto) {
	if (erro instanceof servico.ErroFiltro) return res.status(422).json({ success: false, message: erro.message, erros: [erro.message] });
	if (erro && erro.status && erro.status < 500) return res.status(erro.status).json({ success: false, message: erro.message, ...(erro.erros ? { erros: erro.erros } : {}) });
	console.error(`Retrabalhos (${contexto}):`, erro);
	return res.status(500).json({ success: false, message: `Não foi possível ${contexto} agora. Tente novamente.` });
}

/** Retrabalho de empresa liberada ou responde 404 (devolve null). */
async function lerVisivel(req, res, id) {
	const r = await servico.carregar(idDe(id), { req });
	if (!r) { res.status(404).json({ success: false, message: `Retrabalho ${id} não encontrado.` }); return null; }
	return r;
}

/* ---------------------------------------------------------------- consultas */

module.exports.listar = async function (req, res) {
	try {
		const todos = String(req.query.limit) === '-1' || String(req.query.length) === '-1';
		if (todos && !(await pode(req, '1048.05'))) return negar(res, '1048.05');
		res.json(await servico.listar(req, req.query));
	} catch (erro) { falha(res, erro, 'consultar os retrabalhos'); }
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

module.exports.analise = async function (req, res) {
	try {
		res.json(await servico.analise(req, req.query));
	} catch (erro) { falha(res, erro, 'montar a análise dos retrabalhos'); }
};

module.exports.vinculo = async function (req, res) {
	try {
		const r = await servico.vinculo(req, req.query);
		if (r.status) return res.status(r.status).json({ success: false, message: r.message, ...(r.erros ? { erros: r.erros } : {}) });
		res.json(r);
	} catch (erro) { falha(res, erro, 'consultar o pedido'); }
};

module.exports.pedidos = async function (req, res) {
	try {
		res.json({ data: await servico.buscarPedidos(req, req.query) });
	} catch (erro) { falha(res, erro, 'buscar os pedidos'); }
};

/**
 * GET /retrabalho/busca — busca leve para vincular o retrabalho em outras telas (orçamento e solicitação de compra,
 * contas a pagar): sem a permissão da tela de Retrabalhos, só empresas liberadas. Sem texto, os mais recentes; com texto,
 * a mesma busca da listagem. { total, data: [{ codigo, texto, situacao, situacao_nome, pedido_numero, cliente, produto,
 * classificacao_nome, data_abertura, empresa }] }.
 */
module.exports.busca = async function (req, res) {
	try {
		const limite = Math.min(Math.max(parseInt(req.query.limit || req.query.length, 10) || 20, 1), 50);
		const inicio = Math.max(parseInt(req.query.offset || req.query.start, 10) || 0, 0);
		const r = await servico.listar(req, { busca: req.query.busca || req.query.texto || '', situacao: req.query.situacao || '', offset: inicio, limit: limite });
		res.json({
			total: r.total,
			data: r.data.map((l) => ({
				codigo: l.codigo, situacao: l.situacao, situacao_nome: l.situacao_nome, pedido: l.pedido, pedido_numero: l.pedido_numero, op: l.op,
				cliente: l.cliente_apelido || l.cliente_nome || '', cidade: l.cidade, uf: l.uf, produto: l.produto_descricao || '',
				classificacao_nome: l.classificacao_nome, data_abertura: l.data_abertura, data_ocorrencia: l.data_ocorrencia, empresa: l.empresa,
				descricao: String(l.descricao || '').slice(0, 160),
				texto: [l.codigo, l.pedido ? `Pedido ${l.id_interna || l.pedido}` : (l.op ? `OP ${l.op}` : ''), l.cliente_apelido || l.cliente_nome].filter(Boolean).join(' - '),
			})),
		});
	} catch (erro) { falha(res, erro, 'buscar os retrabalhos'); }
};

/** GET /retrabalho/:id/vinculados — compras, solicitações e contas a pagar com o retrabalho (1048.01). */
module.exports.vinculados = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		res.json(await require('../../services/ppcp/retrabalho_vinculos').vinculados(req, r.codigo));
	} catch (erro) { falha(res, erro, 'consultar as compras e contas a pagar do retrabalho'); }
};

module.exports.ler = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		const [anexos, permissoes] = await Promise.all([servico.anexos(r.codigo), permissoesDoUsuario(req)]);
		res.json({ ...r, anexos, permissoes, bloqueio_exclusao: (await servico.bloqueioExclusao(r)) || null });
	} catch (erro) { falha(res, erro, 'carregar o retrabalho'); }
};

async function permissoesDoUsuario(req) {
	const codigos = { novo: '1048.02', alterar: '1048.03', excluir: '1048.04', relatorios: '1048.05', gerar_op: '1048.06', importar: '1048.07', situacao: '1048.08', termo: '1048.09', despesas: '1048.10', aprovar_despesas: '1048.11' };
	const valores = await Promise.all(Object.values(codigos).map((c) => pode(req, c)));
	return Object.fromEntries(Object.keys(codigos).map((k, i) => [k, valores[i]]));
}

/** GET /retrabalho/:id/resumo — prévia: registro, custos, fotos e os outros retrabalhos do mesmo pedido e cliente. */
module.exports.resumo = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		const visivel = await filiais.condicao(req, 'x.FILIAL');
		const P = require('../../utils/banco_empresa').prefixo();
		const [custos, anexos, permissoes, doPedido, doCliente] = await Promise.all([
			servico.custos(r), servico.anexos(r.codigo), permissoesDoUsuario(req),
			r.pedido ? servico.consultar(`SELECT x.CODIGO codigo, DATE_FORMAT(COALESCE(x.DATA_OCORRENCIA, x.DATA_ABERTURA), '%Y-%m-%d') data, x.SITUACAO situacao, k.NOME classificacao_nome
				FROM ${P}_principal.retrabalho x LEFT JOIN ${P}_principal.retrabalho_classificacao k ON k.CODIGO = x.CLASSIFICACAO
				WHERE x.PEDIDO = :p AND x.CODIGO <> :c${visivel} ORDER BY x.CODIGO DESC LIMIT 10`, { p: r.pedido, c: r.codigo }) : [],
			r.cliente_id ? servico.consultar(`SELECT COUNT(*) quantidade, SUM(x.SITUACAO <> 'R') abertos FROM ${P}_principal.retrabalho x
				JOIN ${P}_principal.cad_orca o ON o.CODIGO = x.PEDIDO WHERE o.CLIENTE = :cli${visivel}`, { cli: r.cliente_id }) : [{}],
		]);
		const fmt = (l) => ({ ...l, codigo: Number(l.codigo), situacao_nome: servico.SITUACOES[l.situacao] || l.situacao });
		res.json({
			...r, custos, anexos, permissoes,
			outros_do_pedido: doPedido.map(fmt),
			cliente_resumo: { retrabalhos: Number(doCliente[0] && doCliente[0].quantidade) || 0, em_aberto: Number(doCliente[0] && doCliente[0].abertos) || 0 },
			bloqueio_exclusao: (await servico.bloqueioExclusao(r)) || null,
		});
	} catch (erro) { falha(res, erro, 'carregar a prévia do retrabalho'); }
};

module.exports.custos = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		res.json(await servico.custos(r));
	} catch (erro) { falha(res, erro, 'calcular os custos do retrabalho'); }
};

/* ---------------------------------------------------------------- gravação */

/**
 * POST /retrabalho — inclui (1048.02). Aceita `anexos_novos` [{ nome, conteudo }] (aplicativo com fotos).
 * Sem 1048.08 (Alterar situação) o retrabalho nasce sempre Aberto, qualquer que seja a situação enviada.
 */
module.exports.criar = async function (req, res) {
	try {
		const corpo = req.body || {};
		const somenteAberto = !(await pode(req, '1048.08'));
		const { erros, dados } = await servico.validar(req, somenteAberto ? { ...corpo, situacao: 'A' } : corpo);
		const lidos = servico.lerAnexos(corpo.anexos_novos);
		const todos = [...erros, ...lidos.erros];
		if (todos.length) return res.status(422).json({ success: false, message: 'Revise os dados do retrabalho.', erros: todos });
		const usuario = Number(req.userId) || 0;
		let codigo;
		await db.transaction(async (transaction) => {
			codigo = await servico.inserir(dados, usuario, transaction);
			await servico.gravarAnexos(codigo, lidos.anexos, { usuario, origem: dados.origem }, transaction);
		});
		const depois = await servico.carregar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: servico.paraLog(depois, lidos.anexos), descricao: `Retrabalho ${codigo}${depois.pedido_numero ? ` do pedido ${depois.pedido_numero}` : ''}` });
		res.status(201).json({ success: true, codigo, message: `Retrabalho ${codigo} registrado.`, retrabalho: depois });
	} catch (erro) { falha(res, erro, 'registrar o retrabalho'); }
};

/**
 * PUT /retrabalho/:id — altera (1048.03). Campos não enviados ficam como estão; `op_retrabalho` vincula uma OP existente.
 * Mudar a situação exige também 1048.08 (403 sem ela; enviar a mesma situação gravada é aceito).
 */
module.exports.alterar = async function (req, res) {
	try {
		const antes = await lerVisivel(req, res, req.params.id);
		if (!antes) return;
		const corpo = req.body || {};
		const situacaoNova = corpo.situacao === undefined || corpo.situacao === null ? '' : String(corpo.situacao).trim().toUpperCase();
		if (situacaoNova && situacaoNova !== antes.situacao && !(await pode(req, '1048.08'))) return negar(res, '1048.08');
		const { erros, dados } = await servico.validar(req, corpo, { atual: antes, codigo: antes.codigo });
		if (erros.length) return res.status(422).json({ success: false, message: 'Revise os dados do retrabalho.', erros });
		await servico.atualizar(antes.codigo, dados, Number(req.userId) || 0);
		const depois = await servico.carregar(antes.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'A', antes: servico.paraLog(antes), depois: servico.paraLog(depois), descricao: `Retrabalho ${antes.codigo}` });
		res.json({ success: true, codigo: antes.codigo, message: `Retrabalho ${antes.codigo} alterado.`, retrabalho: depois });
	} catch (erro) { falha(res, erro, 'alterar o retrabalho'); }
};

/** PUT /retrabalho/:id/situacao { situacao } — só a situação (1048.08 Alterar situação), para o aplicativo e a grid. */
module.exports.situacao = async function (req, res) {
	try {
		const antes = await lerVisivel(req, res, req.params.id);
		if (!antes) return;
		const situacao = String((req.body || {}).situacao || '').trim().toUpperCase();
		if (!servico.SITUACOES[situacao]) return res.status(422).json({ success: false, message: 'Situação inválida (use A, P, E ou R).', erros: ['Situação inválida (use A, P, E ou R).'] });
		if (situacao === antes.situacao) return res.json({ success: true, codigo: antes.codigo, message: `O retrabalho ${antes.codigo} já está ${servico.SITUACOES[situacao].toLowerCase()}.`, retrabalho: antes });
		await servico.executar(`UPDATE ${require('../../utils/banco_empresa').prefixo()}_principal.retrabalho SET SITUACAO = :situacao,
			DATA_RESOLUCAO = IF(:situacao = 'R', IFNULL(DATA_RESOLUCAO, :hoje), NULL), ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE CODIGO = :codigo`,
		{ situacao, hoje: servico.hoje(), usuario: Number(req.userId) || 0, agora: servico.agora(), codigo: antes.codigo });
		const depois = await servico.carregar(antes.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'A', antes: servico.paraLog(antes), depois: servico.paraLog(depois), descricao: `Retrabalho ${antes.codigo}: situação ${servico.SITUACOES[situacao]}` });
		res.json({ success: true, codigo: antes.codigo, message: `Retrabalho ${antes.codigo}: ${servico.SITUACOES[situacao].toLowerCase()}.`, retrabalho: depois });
	} catch (erro) { falha(res, erro, 'mudar a situação do retrabalho'); }
};

/**
 * DELETE /retrabalho?ids=1,2 (ou { ids } no corpo) — tudo ou nada (1048.04): se algum tiver a OP de retrabalho com
 * movimento, nenhum é excluído e a resposta 409 lista os que impedem. As fotos saem junto (ON DELETE CASCADE).
 */
module.exports.excluir = async function (req, res) {
	try {
		const bruto = (req.body && req.body.ids) || req.query.ids || req.params.id || '';
		const ids = [...new Set((Array.isArray(bruto) ? bruto : String(bruto).split(',')).map(idDe).filter(Boolean))];
		if (!ids.length) return res.status(422).json({ success: false, message: 'Escolha os retrabalhos a excluir.', erros: ['Escolha os retrabalhos a excluir.'] });
		const lidos = await servico.carregarVarios(ids, { req });
		const faltando = ids.filter((id) => !lidos.some((r) => r.codigo === id));
		if (faltando.length) return res.status(404).json({ success: false, message: `Retrabalho ${faltando.join(', ')} não encontrado.` });
		const conflitos = [];
		for (const r of lidos) {
			const motivo = await servico.bloqueioExclusao(r);
			if (motivo) conflitos.push({ codigo: r.codigo, pedido: r.pedido_numero, motivo: `Retrabalho ${r.codigo}: ${motivo}` });
		}
		if (conflitos.length) {
			return res.status(409).json({
				success: false, conflitos,
				message: `${conflitos.map((c) => c.motivo).join('; ')}. ${ids.length > 1 ? 'Nenhum dos selecionados foi excluído: desmarque estes ou marque-os como resolvidos.' : 'Marque-o como resolvido em vez de excluir.'}`,
			});
		}
		const anexos = new Map();
		for (const r of lidos) anexos.set(r.codigo, await servico.anexos(r.codigo));
		const P = require('../../utils/banco_empresa').prefixo();
		await db.transaction(async (transaction) => {
			await servico.executar(`DELETE FROM ${P}_principal.retrabalho_termo WHERE RETRABALHO IN (:ids)`, { ids }, transaction);
			await servico.executar(`DELETE FROM ${P}_principal.retrabalho_anexo WHERE RETRABALHO IN (:ids)`, { ids }, transaction);
			await servico.executar(`DELETE FROM ${P}_principal.retrabalho WHERE CODIGO IN (:ids)`, { ids }, transaction);
		});
		await auditoria.registrarLote(req, lidos.map((r) => ({ ...LOG, registroId: r.codigo, acao: 'E', antes: servico.paraLog(r, anexos.get(r.codigo)), descricao: `Retrabalho ${r.codigo}` })));
		res.json({ success: true, excluidos: ids, message: ids.length > 1 ? `${ids.length} retrabalhos excluídos.` : `Retrabalho ${ids[0]} excluído.` });
	} catch (erro) { falha(res, erro, 'excluir os retrabalhos'); }
};

/**
 * Motivos da recusa da OP de retrabalho em linguagem do usuário: a OP segue o roteiro e a estrutura do produto,
 * então a falta de um ou de outro vem com o caminho do cadastro; os demais motivos seguem como o serviço de OP diz.
 */
function motivosRecusaOp(problemas, nomeProduto) {
	return (problemas || []).map((m) => {
		const t = String(m || '');
		if (/não tem roteiro de produção/i.test(t)) {
			const nome = (t.match(/O produto (.+?) não tem roteiro/) || [])[1] || nomeProduto;
			return `O produto ${nome} não tem roteiro de produção (nem o grupo dele). A OP de retrabalho segue o roteiro do produto: cadastre o roteiro do produto ou do grupo em PPCP > Cadastros > Roteiros de produção e gere a OP de novo.`;
		}
		if (/estrutura do produto/i.test(t)) {
			return `O produto ${nomeProduto} não tem estrutura (componentes) cadastrada. A OP de retrabalho usa a estrutura do produto: cadastre-a em Cadastros > Produtos > Estrutura e gere a OP de novo.`;
		}
		return t;
	}).filter(Boolean);
}

/** Recusa do serviço de OP (ErroOrdem) explicada para o retrabalho: cabeçalho com o motivo e a lista do que falta. */
function recusarOp(res, r, erro, nomeProduto) {
	if (erro.status !== 422) {
		return res.status(erro.status).json({ success: false, message: erro.message, ...(erro.status === 409 ? { conflitos: erro.problemas } : {}) });
	}
	const motivos = motivosRecusaOp(erro.problemas && erro.problemas.length ? erro.problemas : [erro.message], nomeProduto);
	return res.status(422).json({
		success: false, erros: motivos,
		message: `A OP de retrabalho do retrabalho ${r.codigo} não pode ser criada: ${motivos.join(' ')}`,
	});
}

/**
 * GET /retrabalho/:id/engenharia — a engenharia do produto do retrabalho (todos os níveis, em lista na ordem da árvore)
 * e, em cada item, se pode ter OP (estrutura e roteiro) ou o motivo: a janela "Gerar OP de retrabalho" (1048.06).
 */
module.exports.engenharia = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		if (!r.produto) return res.status(422).json({ success: false, message: `O retrabalho ${r.codigo} não tem produto. Altere o retrabalho e escolha o item do pedido (ou a OP original).`, erros: ['O retrabalho não tem produto.'] });
		res.json({ codigo: r.codigo, produto: r.produto, ...(await servico.engenharia(r.produto)) });
	} catch (erro) { falha(res, erro, 'carregar a engenharia do produto'); }
};

/**
 * POST /retrabalho/:id/gerar_op — gera a OP de retrabalho pelo serviço oficial de OP (services/ppcp/ordem_producao.js,
 * com roteiro, componentes e operações do produto) e liga ao retrabalho (1048.06). Corpo opcional: { produto (o do
 * retrabalho ou um subproduto da engenharia dele, em qualquer nível; outro = 422; padrão: o do retrabalho),
 * quantidade (padrão 1), roteiro_id, inicio (padrão agora), lote (padrão RET-<código>), previsao, responsavel, setor_acabado, componentes, operacoes, observacoes }. A OP não é ligada ao pedido (o
 * pedido já foi produzido; ligar mudaria a previsão de carregamento). Retrabalho aberto passa a "Em produção".
 * Com { verificar: true } só confere se a OP pode ser criada (nada é gravado): 200 { pode: true } ou 422 com os motivos.
 */
module.exports.gerarOp = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		if (r.op_retrabalho) return res.status(409).json({ success: false, message: `O retrabalho ${r.codigo} já tem a OP de retrabalho ${r.op_retrabalho}.` });
		const corpo = req.body || {};
		const produto = servico.inteiro(corpo.produto) || r.produto;
		if (!produto) return res.status(422).json({ success: false, message: `A OP de retrabalho do retrabalho ${r.codigo} não pode ser criada: o retrabalho não tem produto. Altere o retrabalho, escolha o item do pedido (ou a OP original) e gere a OP de novo.`, erros: ['O retrabalho não tem produto: altere o retrabalho, escolha o item do pedido (ou a OP original) e gere a OP de novo.'] });
		const ordem = require('../../services/ppcp/ordem_producao');
		// OP só de um subproduto: precisa estar na engenharia do produto do retrabalho (que continua o mesmo no registro)
		const subproduto = !!r.produto && Number(produto) !== Number(r.produto);
		const principal = `${r.produto} - ${r.produto_descricao || ''}`;
		if (subproduto && !(await ordem.produtoNaEstrutura(r.produto, produto))) {
			const motivo = `O produto ${produto} não faz parte da engenharia do produto ${principal}. Escolha o produto do retrabalho ou um subproduto dele.`;
			return res.status(422).json({ success: false, message: `A OP de retrabalho do retrabalho ${r.codigo} não pode ser criada: ${motivo}`, erros: [motivo] });
		}
		const descricaoProduto = Number(produto) === Number(r.produto) ? r.produto_descricao : await servico.nomeProduto(produto);
		const nomeProduto = descricaoProduto ? `${produto} - ${descricaoProduto}` : String(produto);
		const observacoes = [`Retrabalho ${r.codigo}${r.pedido_numero ? ` - pedido ${r.pedido_numero}` : ''}${r.cliente_nome ? ` - ${r.cliente_apelido || r.cliente_nome}` : ''}`,
			subproduto ? `Subproduto de ${principal}` : '', r.classificacao_nome ? `Classificação: ${r.classificacao_nome}` : '', servico.texto(corpo.observacoes) || r.descricao].filter(Boolean).join('\n').slice(0, 2000);
		const entrada = {
			produto, quantidade: corpo.quantidade === undefined || corpo.quantidade === '' ? 1 : corpo.quantidade, filial: r.filial,
			roteiro_id: corpo.roteiro_id, inicio: corpo.inicio || servico.agora(), previsao: corpo.previsao, responsavel: corpo.responsavel, setor_acabado: corpo.setor_acabado, componentes: corpo.componentes, operacoes: corpo.operacoes,
			urgente: corpo.urgente, observacoes, pedidos: [], lote: servico.texto(corpo.lote) || `RET-${r.codigo}`,
		};
		if (corpo.verificar === true || corpo.verificar === 'S' || corpo.verificar === '1') {
			try {
				await ordem.montar(entrada, { req, origem: 'tela' });
			} catch (erro) {
				if (erro instanceof ordem.ErroOrdem) return recusarOp(res, r, erro, nomeProduto);
				throw erro;
			}
			return res.json({ success: true, pode: true, codigo: r.codigo });
		}
		let criada;
		try {
			criada = await ordem.criarOrdem(entrada, { req, origem: 'tela', descricao: `OP de retrabalho do retrabalho ${r.codigo}` });
		} catch (erro) {
			if (erro instanceof ordem.ErroOrdem) return recusarOp(res, r, erro, nomeProduto);
			throw erro;
		}
		const P = require('../../utils/banco_empresa').prefixo();
		await servico.executar(`UPDATE ${P}_principal.retrabalho SET OP_RETRABALHO = :op, SITUACAO = IF(SITUACAO = 'A', 'P', SITUACAO), ALTERADO_POR = :usuario, ALTERADO_EM = :agora
			WHERE CODIGO = :codigo AND OP_RETRABALHO = 0`, { op: criada.codigo, usuario: Number(req.userId) || 0, agora: servico.agora(), codigo: r.codigo });
		const depois = await servico.carregar(r.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'A', antes: servico.paraLog(r), depois: servico.paraLog(depois), descricao: `Retrabalho ${r.codigo}: OP de retrabalho ${criada.codigo} gerada${subproduto ? ` só do subproduto ${nomeProduto}` : ''}` });
		res.status(201).json({ success: true, codigo: r.codigo, op_retrabalho: criada.codigo, cod_producao: criada.codProducao, produto: Number(produto), message: `OP de retrabalho ${criada.codigo} gerada para o retrabalho ${r.codigo}${subproduto ? `, só do subproduto ${nomeProduto}` : ''}.`, retrabalho: depois });
	} catch (erro) { falha(res, erro, 'gerar a OP de retrabalho'); }
};

/* ---------------------------------------------------------------- anexos */

module.exports.anexos = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		res.json({ data: await servico.anexos(r.codigo), limite: servico.LIMITE_ANEXOS, tamanho_maximo: servico.MAX_ANEXO });
	} catch (erro) { falha(res, erro, 'carregar as fotos do retrabalho'); }
};

/** POST /retrabalho/:id/anexos { anexos: [{ nome, conteudo (base64 ou data URL) }], origem: 'A' (aplicativo) } — 1048.02 ou .03. */
module.exports.incluirAnexos = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		const atuais = await servico.anexos(r.codigo);
		const corpo = req.body || {};
		const lidos = servico.lerAnexos(corpo.anexos || corpo.anexos_novos, { existentes: atuais.length });
		if (!lidos.anexos.length && !lidos.erros.length) lidos.erros.push('Escolha ao menos uma foto ou arquivo.');
		if (lidos.erros.length) return res.status(422).json({ success: false, message: 'Revise os arquivos.', erros: lidos.erros });
		await db.transaction((transaction) => servico.gravarAnexos(r.codigo, lidos.anexos, { usuario: Number(req.userId) || 0, origem: String(corpo.origem || 'W').toUpperCase() }, transaction));
		const depois = await servico.anexos(r.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'A', antes: { anexos: atuais.map((a) => a.nome).join(', ') }, depois: { anexos: depois.map((a) => a.nome).join(', ') }, descricao: `Retrabalho ${r.codigo}: ${lidos.anexos.length} arquivo(s) incluído(s)` });
		res.status(201).json({ success: true, message: `${lidos.anexos.length} arquivo(s) incluído(s) no retrabalho ${r.codigo}.`, data: depois });
	} catch (erro) { falha(res, erro, 'incluir as fotos do retrabalho'); }
};

async function anexoVisivel(req, res) {
	const P = require('../../utils/banco_empresa').prefixo();
	const [a] = await servico.consultar(`SELECT a.ID id, a.RETRABALHO retrabalho, a.DESPESA despesa, a.NOME_ORIGINAL nome, a.TIPO tipo FROM ${P}_principal.retrabalho_anexo a WHERE a.ID = :id`, { id: idDe(req.params.anexoId) });
	if (!a || !(await servico.carregar(a.retrabalho, { req }))) { res.status(404).json({ success: false, message: 'Arquivo não encontrado.' }); return null; }
	return a;
}

/** GET /retrabalho/anexo/:anexoId — o arquivo (inline; ?baixar=1 para download). */
module.exports.anexo = async function (req, res) {
	try {
		const a = await anexoVisivel(req, res);
		if (!a) return;
		const P = require('../../utils/banco_empresa').prefixo();
		const [c] = await servico.consultar(`SELECT CONTEUDO conteudo FROM ${P}_principal.retrabalho_anexo WHERE ID = :id`, { id: a.id });
		const nome = String(a.nome || 'anexo').replace(/["\\\r\n]/g, '_');
		res.set('Content-Type', a.tipo || 'application/octet-stream');
		res.set('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.set('X-Content-Type-Options', 'nosniff');
		res.send(Buffer.from((c && c.conteudo) || []));
	} catch (erro) { falha(res, erro, 'abrir o arquivo'); }
};

/** DELETE /retrabalho/anexo/:anexoId (1048.03). */
module.exports.excluirAnexo = async function (req, res) {
	try {
		const a = await anexoVisivel(req, res);
		if (!a) return;
		// Comprovante de despesa: troca ou sai junto com a despesa (PUT/DELETE /retrabalho/despesa/:id, 1048.10)
		if (a.despesa) return res.status(409).json({ success: false, message: `O arquivo ${a.nome} é o comprovante da despesa ${a.despesa}: troque-o ou exclua-o na própria despesa.` });
		const P = require('../../utils/banco_empresa').prefixo();
		await servico.executar(`DELETE FROM ${P}_principal.retrabalho_anexo WHERE ID = :id`, { id: a.id });
		await auditoria.registrar(req, { ...LOG, registroId: Number(a.retrabalho), acao: 'A', antes: { anexos: a.nome }, depois: { anexos: '' }, descricao: `Retrabalho ${a.retrabalho}: arquivo ${a.nome} excluído` });
		res.json({ success: true, message: `Arquivo ${a.nome} excluído.` });
	} catch (erro) { falha(res, erro, 'excluir o arquivo'); }
};

/* ---------------------------------------------------------------- importação */

/**
 * POST /retrabalho/importar { linhas: [...], simular: true|false, atualizar: false } (1048.07). Simulando, devolve
 * linha a linha o que será gravado e os problemas; gravando, inclui (ou atualiza, com `atualizar`) só as linhas sem erro.
 */
module.exports.importar = async function (req, res) {
	try {
		const corpo = req.body || {};
		if (!Array.isArray(corpo.linhas) || !corpo.linhas.length) return res.status(422).json({ success: false, message: 'Envie as linhas da planilha.', erros: ['Envie as linhas da planilha.'] });
		if (corpo.linhas.length > importacao.MAX_LINHAS) return res.status(422).json({ success: false, message: `Importe até ${importacao.MAX_LINHAS} linhas por vez.`, erros: [`Importe até ${importacao.MAX_LINHAS} linhas por vez.`] });
		const simular = corpo.simular !== false && corpo.simular !== 'false' && corpo.simular !== 0;
		const analise = await importacao.analisar(req, corpo.linhas, { atualizar: corpo.atualizar === true || corpo.atualizar === 'S' });
		if (simular) return res.json({ success: true, simulacao: true, ...analise });

		const usuario = Number(req.userId) || 0;
		const gravadas = [];
		for (const l of analise.linhas.filter((x) => x.acao === 'incluir' || x.acao === 'atualizar')) {
			const atual = l.existente ? await servico.carregar(l.existente) : null;
			const { erros, dados } = await servico.validar(req, l.dados, { atual, codigo: l.existente || 0 });
			if (erros.length) { l.acao = 'erro'; l.erros.push(...erros); continue; }
			if (atual) {
				await servico.atualizar(atual.codigo, dados, usuario);
				gravadas.push({ linha: l, codigo: atual.codigo, antes: atual });
			} else {
				const codigo = await servico.inserir(dados, usuario);
				gravadas.push({ linha: l, codigo, antes: null });
			}
			l.codigo = gravadas[gravadas.length - 1].codigo;
		}
		const depois = await servico.carregarVarios(gravadas.map((g) => g.codigo));
		await auditoria.registrarLote(req, gravadas.map((g) => ({
			...LOG, registroId: g.codigo, acao: g.antes ? 'A' : 'I', antes: g.antes ? servico.paraLog(g.antes) : null,
			depois: servico.paraLog(depois.find((d) => d.codigo === g.codigo)), descricao: `Retrabalho ${g.codigo} (importado da planilha, ID ${g.linha.id_origem})`,
		})));
		const conta = (a) => analise.linhas.filter((x) => x.acao === a).length;
		const incluidos = gravadas.filter((g) => !g.antes).length;
		const atualizados = gravadas.length - incluidos;
		res.json({
			success: true, simulacao: false, linhas: analise.linhas,
			resumo: { ...analise.resumo, incluidos, atualizados, ignorar: conta('ignorar'), erro: conta('erro') },
			message: `${incluidos} retrabalho(s) importado(s)${atualizados ? `, ${atualizados} atualizado(s)` : ''}${conta('erro') ? `; ${conta('erro')} linha(s) com erro não foram importadas` : ''}.`,
		});
	} catch (erro) { falha(res, erro, 'importar a planilha de retrabalhos'); }
};

/* ---------------------------------------------------------------- termo de entrega */

/** GET /retrabalho/:id/termos — termos do retrabalho, sugestões para um novo e se o XKEYchat está ativo (1048.01). */
module.exports.termos = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		res.json({ ...(await termo.painel(r)), permitido: await pode(req, '1048.09') });
	} catch (erro) { falha(res, erro, 'carregar os termos de entrega'); }
};

/** POST /retrabalho/:id/termo { forma P|X|W, data_entrega, hora_entrega, responsavel, documento, observacao, celular } (1048.09). */
module.exports.criarTermo = async function (req, res) {
	try {
		const r = await lerVisivel(req, res, req.params.id);
		if (!r) return;
		const feito = await termo.criar(req, r, req.body || {});
		const t = feito.termo;
		const message = t.forma === 'X'
			? `Termo de entrega nº ${t.id} na fila do MaestriaTech Chat para ${t.celular_formatado}. A resposta aparece no retrabalho e no sino.`
			: t.forma === 'W' ? `Termo de entrega nº ${t.id} gerado: envie a mensagem no WhatsApp Web.` : `Termo de entrega nº ${t.id} gerado.`;
		res.status(201).json({ success: true, message, ...feito });
	} catch (erro) { falha(res, erro, 'gerar o termo de entrega'); }
};

/** Termo + retrabalho visível (404 sem eles). */
async function termoVisivel(req, res) {
	const P = require('../../utils/banco_empresa').prefixo();
	const [t] = await servico.consultar(`SELECT RETRABALHO retrabalho FROM ${P}_principal.retrabalho_termo WHERE ID = :id`, { id: idDe(req.params.termoId) });
	const r = t ? await servico.carregar(t.retrabalho, { req }) : null;
	if (!r) { res.status(404).json({ success: false, message: `Termo de entrega ${req.params.termoId} não encontrado.` }); return null; }
	return { r, t: await termo.termoDo(r, idDe(req.params.termoId)) };
}

/** GET /retrabalho/termo/:termoId/pdf — o PDF do termo (inline; ?baixar=1 para download) (1048.01). */
module.exports.termoPdf = async function (req, res) {
	try {
		const achado = await termoVisivel(req, res);
		if (!achado) return;
		const arquivo = await termo.pdf(achado.r, achado.t, { usuario: await termo.nomeUsuario(req.userId) });
		const nome = `termo-entrega-retrabalho-${achado.r.codigo}-${achado.t.id}.pdf`;
		res.set('Content-Type', 'application/pdf');
		res.set('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome}"`);
		res.send(arquivo);
	} catch (erro) { falha(res, erro, 'gerar o PDF do termo de entrega'); }
};

/** POST /retrabalho/termo/:termoId/reenviar { celular? } — de novo pelo XKEYchat (1048.09). */
module.exports.reenviarTermo = async function (req, res) {
	try {
		const achado = await termoVisivel(req, res);
		if (!achado) return;
		const t = await termo.reenviar(req, achado.r, achado.t, req.body || {});
		res.json({ success: true, message: `Termo de entrega nº ${t.id} na fila do MaestriaTech Chat para ${t.celular_formatado}.`, termo: t });
	} catch (erro) { falha(res, erro, 'reenviar o termo de entrega'); }
};

/** POST /retrabalho/termo/:termoId/assinado { arquivo: { nome, conteudo } } — anexa o termo assinado e confirma (1048.09). */
module.exports.termoAssinado = async function (req, res) {
	try {
		const achado = await termoVisivel(req, res);
		if (!achado) return;
		const corpo = req.body || {};
		const lidos = servico.lerAnexos(corpo.arquivo ? [corpo.arquivo] : []);
		if (!lidos.anexos.length && !lidos.erros.length) lidos.erros.push('Escolha o arquivo do termo assinado (PDF ou foto).');
		if (lidos.erros.length) return res.status(422).json({ success: false, message: 'Revise o arquivo.', erros: lidos.erros });
		const feito = await termo.confirmar(req, achado.r, achado.t, { anexo: lidos.anexos[0] });
		res.json({ success: true, message: `Termo assinado anexado ao retrabalho ${achado.r.codigo}${feito.resolvido ? '; o retrabalho passou para Resolvido' : ''}.`, ...feito });
	} catch (erro) { falha(res, erro, 'anexar o termo assinado'); }
};

/** POST /retrabalho/termo/:termoId/confirmar { observacao } — confirmação manual (ex.: resposta no WhatsApp Web) (1048.09). */
module.exports.confirmarTermo = async function (req, res) {
	try {
		const achado = await termoVisivel(req, res);
		if (!achado) return;
		const observacao = String((req.body || {}).observacao || '').trim();
		if (!observacao) return res.status(422).json({ success: false, message: 'Conte como o recebimento foi confirmado.', erros: ['Conte como o recebimento foi confirmado (ex.: respondeu no WhatsApp em 15/12).'] });
		const feito = await termo.confirmar(req, achado.r, achado.t, { observacao });
		res.json({ success: true, message: `Termo de entrega nº ${achado.t.id} confirmado${feito.resolvido ? '; o retrabalho passou para Resolvido' : ''}.`, ...feito });
	} catch (erro) { falha(res, erro, 'confirmar o termo de entrega'); }
};
