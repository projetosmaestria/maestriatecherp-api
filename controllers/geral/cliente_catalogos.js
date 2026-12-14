const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const { ErroBaixa } = b;
const gv = require('../../services/vendas/gestao_vendas');

/*
 * "Catálogos enviados" do menu Mais ações de Clientes (menu de contexto da consulta de clientes do desktop,
 * ppGestaoCatalogosEnviados → TFRM_ConsultaCatalogosCliente). Regras em services/vendas/gestao_vendas/catalogos_cliente.js.
 *
 *   GET    /cliente/:id/catalogos                 479.06  lista (lotes e individuais), catálogos ativos, folhas de etiqueta
 *   POST   /cliente/:id/catalogos                 479.07  { catalogo } inclui um envio individual
 *   POST   /cliente/:id/catalogos/enviados        479.07  { linhas: [] } marca como enviados
 *   DELETE /cliente/:id/catalogos/:linha          479.07  remove um envio individual ainda não enviado
 *   POST   /cliente/:id/catalogos/etiqueta        480.06  { gabarito, endereco, copias, posicao_inicial, marcar_envio, linhas }
 *                                                         → { pdf (base64), etiquetas, paginas, avisos, marcados }
 *
 * Como nas demais ações do cliente, o cliente de outro vendedor exige 001.22. Tudo vai para o histórico do cliente.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; ';
const PERMISSOES = {
	ver: { codigo: '479.06', nome: 'Visualizar Catálogos do Cliente', acao: 'ver os catálogos enviados ao cliente', caminho: '479 - GESTAO VENDAS: Catalogos' },
	vincular: { codigo: '479.07', nome: 'Vincular ao Cliente', acao: 'incluir, marcar como enviado ou remover catálogos do cliente', caminho: '479 - GESTAO VENDAS: Catalogos' },
	etiquetas: { codigo: '480.06', nome: 'Imprimir Etiquetas', acao: 'imprimir a etiqueta do catálogo', caminho: '480 - GESTAO VENDAS: Catalogos - Lotes' },
	outros: { codigo: '001.22', nome: 'Consultar detalhes de clientes de outros vendedores', acao: 'consultar clientes de outros vendedores', caminho: 'Cadastros &gt; Clientes &gt; 001 - Cadastro' },
};
const ROTULOS = { catalogo_individual: 'Catálogo (envio individual)', catalogos_enviados: 'Catálogos enviados' };

function negar(res, p) {
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${p.caminho} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
		permissao: p.codigo,
	});
}

const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);

/** Confere a permissão e o acesso ao cliente (001.22 para cliente de outro vendedor); devolve o cliente ou null. */
async function clienteDaAcao(req, res, permissao) {
	if (!(await pode(req, PERMISSOES.ver))) { negar(res, PERMISSOES.ver); return null; }
	if (permissao !== PERMISSOES.ver && !(await pode(req, permissao))) { negar(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [c] = await b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, VENDEDOR vendedor FROM ${b.PUB()}.cad_clie WHERE CODIGO = :codigo`, { codigo });
	if (!c) { res.status(404).json({ message: 'Cliente não encontrado.' }); return null; }
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	if (vendedor && String(c.vendedor || 0) !== String(req.userId) && !(await pode(req, PERMISSOES.outros))) { negar(res, PERMISSOES.outros); return null; }
	return { ...c, codigo: Number(c.codigo) };
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
	console.error(`Catálogos do cliente: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const rota = (permissao, contexto, executar) => async (req, res) => {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES[permissao]);
		if (!c) return undefined;
		return await executar(req, res, c, { usuario: Number(req.userId) || 0 });
	} catch (erro) {
		return responderErro(res, erro, contexto);
	}
};

const textoLinha = (l) => `${l.catalogo} - ${l.catalogo_nome}${l.tipo === 'individual' ? ' (individual)' : l.lote ? ` (lote ${l.lote})` : ' (lote excluído)'}`;
const registrar = (req, c, antes, depois) => auditoria.registrar(req, {
	tabela: 'cad_clie', entidade: 'Cliente', registroId: c.codigo, acao: 'A', descricao: c.apelido || c.nome, rotulos: ROTULOS, antes, depois,
});

module.exports.index = rota('ver', 'consultar os catálogos do cliente', async (req, res, c) => {
	const [vincular, etiquetas] = await Promise.all([pode(req, PERMISSOES.vincular), pode(req, PERMISSOES.etiquetas)]);
	res.json({
		cliente: { codigo: c.codigo, nome: c.nome, apelido: c.apelido || '' },
		data: await gv.catalogosCliente.linhas(c.codigo),
		catalogos: await gv.catalogosCliente.catalogosAtivos(),
		gabaritos: gv.etiquetas.opcoesGabaritos(), enderecos: gv.tabelas.ENDERECOS,
		pode: { vincular: Boolean(vincular), etiquetas: Boolean(etiquetas) },
	});
});

module.exports.adicionar = rota('vincular', 'incluir o catálogo', async (req, res, c, ctx) => {
	const r = await gv.catalogosCliente.adicionar(c.codigo, (req.body || {}).catalogo, ctx);
	await registrar(req, c, { catalogo_individual: '' }, { catalogo_individual: `${r.catalogo} - ${r.catalogo_nome} incluído` });
	res.status(201).json({ ...r, message: 'Catálogo incluído na lista do cliente.' });
});

module.exports.enviados = rota('vincular', 'marcar os catálogos como enviados', async (req, res, c, ctx) => {
	const r = await gv.catalogosCliente.marcarEnviado(c.codigo, (req.body || {}).linhas, ctx);
	if (r.marcadas.length) await registrar(req, c, { catalogos_enviados: '' }, { catalogos_enviados: r.marcadas.map(textoLinha).join('; ') });
	res.json({ marcados: r.marcadas.length, message: r.marcadas.length ? `${r.marcadas.length} catálogo(s) marcado(s) como enviado(s).` : 'Os catálogos selecionados já estavam enviados.' });
});

module.exports.remover = rota('vincular', 'remover o catálogo', async (req, res, c, ctx) => {
	const l = await gv.catalogosCliente.remover(c.codigo, req.params.linha, ctx);
	await registrar(req, c, { catalogo_individual: `${l.catalogo} - ${l.catalogo_nome}` }, { catalogo_individual: 'removido' });
	res.json({ removido: l.linha, message: 'Catálogo removido da lista do cliente.' });
});

module.exports.etiqueta = rota('etiquetas', 'gerar a etiqueta', async (req, res, c, ctx) => {
	const body = req.body || {};
	const op = gv.etiquetas.opcoes(body);
	const r = await gv.etiquetas.pdfCliente(c.codigo, op);
	let marcados = 0;
	if (op.marcar && Array.isArray(body.linhas) && body.linhas.length) {
		const m = await gv.catalogosCliente.marcarEnviado(c.codigo, body.linhas, ctx);
		marcados = m.marcadas.length;
		if (marcados) await registrar(req, c, { catalogos_enviados: '' }, { catalogos_enviados: `${m.marcadas.map(textoLinha).join('; ')} (etiqueta)` });
	}
	res.json({ pdf: r.pdf.buffer.toString('base64'), etiquetas: r.etiquetas, paginas: r.pdf.paginas, avisos: r.avisos, marcados });
});
