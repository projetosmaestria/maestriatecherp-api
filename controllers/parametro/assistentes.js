const permissao = require('../../utils/permissao_configuracoes');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const listagem = require('../../utils/listagem_sql');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const { respondeuFiltroInvalido } = require('../../utils/listagem_cadastro');
const servico = require('../../services/parametro/assistentes');
const configuracao = require('../../services/parametro/assistente_configuracao');
const acessoDoUsuario = require('../../services/parametro/assistente_acesso');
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
 * O próprio acesso, sem permissão (usado pela ferramenta meu_acesso do assistente):
 *   GET  /assistentes/meu_acesso      colaborador, empresas liberadas e a situação de cada consulta
 * "Configurar IA" do colaborador (o próprio usuário, ou qualquer um com a 1073.03); só lê:
 *   GET  /assistentes/configuracao/:colaborador         endereço, assistentes e se já estão conectados
 *   GET  /assistentes/configuracao/:colaborador/teste   assistente=CLAUDE|CHATGPT: confere cada etapa da conexão
 * Tela de autorização (App\Controllers\Assistente do SAX Web), com os parâmetros que o assistente mandou em `pedido`:
 *   POST /assistentes/pedido          confere, sem gravar: quem pede e se o usuário pode autorizar
 *   POST /assistentes/autorizacao     { pedido, autorizar: 'S'|'N' }: grava e devolve o endereço de retorno
 * Empresa com servidor próprio: estas rotas são da API do cliente e a conexão é da API central (mcp/central.js). A tela
 * manda central = true (e o cnpj do login): a central confere o pedido e monta o retorno, e aqui volta só o codigo.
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

module.exports.meuAcesso = rota('carregar o seu acesso', async (req, res) => res.json(await acessoDoUsuario.meuAcesso(req)));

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

/* ---------- Configurar IA ---------- */

/** Colaborador da rota, se o usuário pode configurar a IA dele; senão responde 403 ou 404 e devolve null. */
async function doColaborador(req, res) {
	const codigo = listagem.inteiro(helper.verificarDecodificarPk(req.params.colaborador));
	const proprio = !!codigo && codigo === Number(req.userId);
	if (!proprio && !(await permissao.exigir(req, res, permissao.ASSISTENTES_TODOS))) return null;
	const c = codigo ? await configuracao.colaborador(codigo) : null;
	if (!c) return void res.status(404).json({ message: 'Colaborador não encontrado.' });
	// Quem abriu pode autorizar? Só o próprio, e não pelo Acesso restrito nem pelo "Acessar como"
	return { ...c, proprio: proprio && !req.restrito && !req.acessadoPor };
}

module.exports.configuracao = rota('carregar a configuração da IA', async (req, res) => {
	const colaborador = await doColaborador(req, res);
	if (colaborador) res.json({ colaborador, ...(await configuracao.configuracao(colaborador.codigo)) });
});

module.exports.testar = rota('testar a conexão', async (req, res) => {
	const colaborador = await doColaborador(req, res);
	if (!colaborador) return;
	const { assistente } = req.query;
	if (!configuracao.OPCOES.includes(assistente)) return void res.status(422).json({ message: 'Escolha o assistente: Claude ou ChatGPT.' });
	res.json(await configuracao.testar({ codigo: colaborador.codigo, assistente, ip: auditoria.ipDaRequisicao(req), central: req.query.central === '1', tokenApi: req.headers['token-api-sax'] }));
});

/* ---------- autorização ---------- */

/** Só o próprio usuário conecta: nem o Acesso restrito, nem quem entrou como outra pessoa. */
const motivoRecusa = async (req) => (req.restrito || req.acessadoPor ? conexoes.MSG.RESTRITO : conexoes.impedimento(req.userId));

const daCentral = (req) => !!req.body && req.body.central === true;

/** CNPJ que vai no código: diz à API central qual empresa é (em banco único, o que a tela mandou). */
function cnpjDoLogin(req) {
	if (bancoEmpresa.multiEmpresa()) return bancoEmpresa.atual().cnpj;
	return daCentral(req) ? String(req.body.cnpj || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() : undefined;
}

function lerPedido(req, res) {
	const doCliente = daCentral(req);
	if (!doCliente && !oauth.ligado()) return void res.status(409).json({ message: 'Os assistentes de IA não estão disponíveis neste servidor.' });
	const pedido = oauth.lerPedido((req.body && req.body.pedido) || {}, { doCliente });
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
	const cnpj = cnpjDoLogin(req);
	if (daCentral(req) && !/^[A-Z0-9]{14}$/.test(cnpj)) return void res.status(422).json({ message: 'Informe o CNPJ da empresa.' });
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
	const codigo = acesso.emitirCodigo({ id, cnpj });
	res.json(daCentral(req) ? { codigo } : { retorno: oauth.retornar(pedido.retorno, { code: codigo, state: pedido.estado }) });
});
