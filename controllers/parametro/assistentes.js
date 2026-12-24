const permissao = require('../../utils/permissao_configuracoes');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const listagem = require('../../utils/listagem_sql');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { respondeuFiltroInvalido } = require('../../utils/listagem_cadastro');
const servico = require('../../services/parametro/assistentes');
const filtros = require('./assistentes_filtros');
const conexoes = require('../../mcp/conexoes');
const acesso = require('../../mcp/acesso');
const oauth = require('../../mcp/oauth');

/*
 * Assistentes de IA conectados ao SAX Web (servidor MCP, docs/mcp/decisoes.md). Cada um vê e cancela as próprias conexões
 * (1073.01); com a 1073.03, as de todos:
 *   GET  /assistentes                 texto, situacao, avancado, colunas, ordem, offset, limit, somente_total
 *   GET  /assistentes/filtros         catálogo do filtro avançado
 *   GET  /assistentes/:id/consultas   o que o assistente consultou (offset, limit)
 *   POST /assistentes/cancelar        { ids: [] }
 * Tela de autorização (App\Controllers\Assistente do SAX Web), com os parâmetros que o assistente mandou em `pedido`:
 *   POST /assistentes/pedido          confere, sem gravar: quem pede e se o usuário pode autorizar
 *   POST /assistentes/autorizacao     { pedido, autorizar: 'S'|'N' }: grava e devolve o endereço de retorno
 */

const ROTULOS = { colaborador: 'Colaborador', assistente: 'Assistente', situacao: 'Situação', validade: 'Vale até' };
const MAXIMO_CANCELAR = 200;

const rota = (contexto, executar) => async function (req, res) {
	try {
		await executar(req, res);
	} catch (erro) {
		if (respondeuFiltroInvalido(erro, res)) return;
		if (conexoes.semBanco(erro)) return void res.status(409).json({ message: conexoes.MSG.SEM_BANCO });
		console.error(`Assistentes de IA: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
	}
};

/** { todos } para quem pode abrir a tela; sem permissão, responde 403 e devolve null. */
async function alcance(req, res) {
	const todos = !!(await helper.verificarPermissao('1073.03', req.userId));
	if (!todos && !(await permissao.exigir(req, res, permissao.ASSISTENTES))) return null;
	return { todos, colaborador: Number(req.userId) };
}

module.exports.index = rota('carregar os assistentes', async (req, res) => {
	const quem = await alcance(req, res);
	if (!quem) return;
	const pagina = listagem.preparar(req.query, {
		campos: filtros.campos(), colunas: filtros.colunas(), permitido: await filtros.permitido(req),
		ordenacoes: filtros.ORDENACOES, padrao: `FIELD(${filtros.SITUACAO}, 'ATIVA') DESC, c.ID DESC`, desempate: 'c.ID',
	});
	res.json({ ...(await servico.listar(req.query, pagina, quem)), todos: quem.todos });
});

module.exports.filtros = rota('carregar os filtros', async (req, res) => {
	if (!(await alcance(req, res))) return;
	const campos = catalogoPublico(filtros.campos(), await filtros.permitido(req)).map((c) => (filtros.opcoes[c.campo] ? { ...c, opcoes: filtros.opcoes[c.campo]() } : c));
	// Endereço que a pessoa informa no assistente (null com os assistentes desligados neste servidor)
	res.json({ campos, atalhos: filtros.ATALHOS, endereco: oauth.ligado() ? oauth.recurso() : null });
});

module.exports.consultas = rota('carregar as consultas', async (req, res) => {
	const quem = await alcance(req, res);
	if (!quem) return;
	const [conexao] = await servico.porIds([listagem.inteiro(req.params.id)], quem);
	if (!conexao) return void res.status(404).json({ message: 'Conexão não encontrada.' });
	res.json({ conexao, dias: conexoes.DIAS_REGISTRO, ...(await servico.consultas(conexao.id, req.query)) });
});

module.exports.cancelar = rota('cancelar a conexão', async (req, res) => {
	const quem = await alcance(req, res);
	if (!quem) return;
	const ids = [...new Set([].concat((req.body && req.body.ids) || []).map(listagem.inteiro).filter(Boolean))];
	if (!ids.length) return void res.status(422).json({ message: 'Escolha ao menos uma conexão.' });
	if (ids.length > MAXIMO_CANCELAR) return void res.status(422).json({ message: `Cancele até ${MAXIMO_CANCELAR} conexões por vez.` });
	const lista = await servico.porIds(ids, quem);
	// As de outro colaborador, sem a 1073.03, respondem como as que não existem
	if (lista.length !== ids.length) return void res.status(404).json({ message: 'Conexão não encontrada. Atualize a lista.' });
	const canceladas = [];
	for (const c of lista) {
		const motivo = Number(c.colaborador_id) === quem.colaborador ? 'PELO_USUARIO' : 'POR_OUTRO_USUARIO';
		if (!(await conexoes.cancelar(c.id, { por: quem.colaborador, motivo }))) continue; // já não estava ativa
		canceladas.push(c.id);
		await auditoria.registrar(req, {
			tabela: 'assistente_conexao', entidade: `Assistente de IA (${c.assistente_nome} de ${c.colaborador})`, registroId: c.id, acao: 'A',
			antes: { situacao: 'Ativa' }, depois: { situacao: 'Cancelada' }, rotulos: ROTULOS,
		});
	}
	const n = canceladas.length;
	res.json({ canceladas, message: !n ? 'As conexões escolhidas já não estavam ativas.' : n === 1 ? 'Conexão cancelada. O assistente não consulta mais.' : `${n} conexões canceladas. Os assistentes não consultam mais.` });
});

/* ---------- autorização ---------- */

/** Só o próprio usuário conecta: nem o Acesso restrito, nem quem entrou como outra pessoa. */
const motivoRecusa = async (req) => (req.restrito || req.acessadoPor ? conexoes.MSG.RESTRITO : conexoes.impedimento(req.userId));

function lerPedido(req, res) {
	if (!oauth.ligado()) return void res.status(409).json({ message: 'Os assistentes de IA não estão disponíveis neste servidor.' });
	const pedido = oauth.lerPedido((req.body && req.body.pedido) || {});
	if (pedido.erro) return void res.status(422).json({ message: pedido.erro });
	return pedido;
}

module.exports.pedido = rota('conferir o pedido', async (req, res) => {
	const pedido = lerPedido(req, res);
	if (!pedido) return;
	if (pedido.recusa) return void res.json({ recusa: pedido.recusa });
	const { nome, empresa } = pedido.assistente;
	res.json({ assistente: { nome, empresa }, impedimento: await motivoRecusa(req), dias_sem_uso: conexoes.DIAS_SEM_USO, dias_total: conexoes.DIAS_TOTAL });
});

module.exports.autorizacao = rota('autorizar o assistente', async (req, res) => {
	const pedido = lerPedido(req, res);
	if (!pedido) return;
	if (pedido.recusa) return void res.json({ retorno: pedido.recusa });
	if (req.body.autorizar !== 'S') return void res.json({ retorno: oauth.retornar(pedido.retorno, { error: 'access_denied', state: pedido.estado }) });
	const impedimento = await motivoRecusa(req);
	if (impedimento) return void res.status(403).json({ message: impedimento });
	const id = await conexoes.autorizar({
		colaborador: Number(req.userId), assistente: pedido.assistente.chave, clienteId: pedido.clienteId, retorno: pedido.retorno, desafio: pedido.desafio, ip: auditoria.ipDaRequisicao(req),
	});
	const [c] = await servico.porIds([id], { todos: true });
	await auditoria.registrar(req, {
		tabela: 'assistente_conexao', entidade: `Assistente de IA (${c.assistente_nome} de ${c.colaborador})`, registroId: id, acao: 'I', antes: null,
		depois: { colaborador: c.colaborador, assistente: c.assistente_nome, situacao: 'Autorizada', validade: String(c.validade).slice(0, 10) }, rotulos: ROTULOS,
	});
	const cnpj = bancoEmpresa.multiEmpresa() ? bancoEmpresa.atual().cnpj : undefined;
	res.json({ retorno: oauth.retornar(pedido.retorno, { code: acesso.emitirCodigo({ id, cnpj }), state: pedido.estado }) });
});
