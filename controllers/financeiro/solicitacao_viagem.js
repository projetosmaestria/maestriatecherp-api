const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const b = require('../../services/financeiro/baixa/banco');
const viagem = require('../../services/financeiro/solicitacao_viagem');

/*
 * Financeiro > Pagamentos > Solicitação de viagem (SolicitacaoViagem.pas / CadSolicitacaoViagem.pas do desktop). Só a
 * parte HTTP (permissões, respostas, auditoria e logs do desktop); as regras ficam em services/financeiro/solicitacao_viagem/.
 *
 *   GET    /solicitacao_viagem/opcoes        empresas, despesas ativas, usuário e o que ele pode fazer
 *   GET    /solicitacao_viagem/filtros       catálogo do filtro avançado
 *   GET    /solicitacao_viagem/              listagem com o resumo (as próprias; todas com 201.01 ou 201.02)
 *   GET    /solicitacao_viagem/:id           solicitação com as despesas
 *   POST   /solicitacao_viagem/              inclui (201.04)
 *   PUT    /solicitacao_viagem/:id           altera, só enquanto aguarda (201.04)
 *   POST   /solicitacao_viagem/:id/aprovar   aprova; com adiantamento gera o pagamento (201.01)
 *   POST   /solicitacao_viagem/:id/rejeitar  rejeita com o motivo (201.01)
 *   POST   /solicitacao_viagem/:id/estornar  volta a rejeitada para "Aguardando" (201.01)
 *   DELETE /solicitacao_viagem/:ids          exclui aguardando/rejeitadas, tudo ou nada (201.04)
 * Solicitar para outro colaborador exige 201.02; escolher o veículo, 201.03; mudar o valor unitário, 201.01.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; 201 - Solicitação de Viagem';
const PERMISSOES = {
	aprovar: { codigo: '201.01', funcao: 'Aprova', acao: 'aprovar, rejeitar ou estornar solicitações de viagem' },
	outros: { codigo: '201.02', funcao: 'Solicita para outros', acao: 'solicitar viagem para outros colaboradores' },
	veiculo: { codigo: '201.03', funcao: 'Específica Veículo', acao: 'escolher o veículo da viagem' },
	solicitar: { codigo: '201.04', funcao: 'Solicita Viagem', acao: 'cadastrar, alterar ou excluir solicitações de viagem' },
};

const LOG = {
	tabela: 'cad_solicitacao_viagem', entidade: 'Solicitação de viagem',
	rotulos: {
		empresa: 'Empresa', solicitante: 'Solicitante', destino: 'Destino', saida: 'Saída', retorno: 'Retorno', adiantamento: 'Solicita adiantamento',
		veiculo: 'Veículo', valor: 'Valor das despesas', plano: 'Plano financeiro', centro: 'Centro de custo', situacao: 'Situação',
		motivo: 'Motivo da rejeição', pagamento: 'Contas a pagar', observacao: 'Observações',
	},
};

const recusa = (p) => ({
	message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.funcao} (${p.codigo})</small>`,
	permissao: p.codigo,
});

const tem = (req, chave) => helper.verificarPermissao(PERMISSOES[chave].codigo, req.userId);

/** Confere uma das permissões (a primeira da lista é a da mensagem); 403 com o caminho quando nenhuma. Lista vazia = só login. */
async function barrar(req, res, chaves) {
	if (!chaves.length) return false;
	for (const k of chaves) if (await tem(req, k)) return false;
	res.status(403).json(recusa(PERMISSOES[chaves[0]]));
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof viagem.ErroViagem || erro instanceof b.ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: erro.erros || [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`Solicitação de viagem: erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Não foi possível ${contexto}.` });
}

/** Rota protegida: confere as permissões (qualquer uma das chaves) e padroniza o erro. */
const rota = (chaves, contexto, fn) => async (req, res) => {
	try {
		if (await barrar(req, res, chaves)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** O que o usuário pode fazer (uma consulta por permissão, em paralelo). */
async function poderes(req) {
	const [aprovar, outros, veiculo, solicitar] = await Promise.all(['aprovar', 'outros', 'veiculo', 'solicitar'].map((k) => tem(req, k)));
	return { aprovar, outros, veiculo, solicitar, ver_todas: aprovar || outros };
}

async function acessoDe(req) {
	const p = await poderes(req);
	return {
		usuario: Number(req.userId) || 0, verTodas: p.ver_todas, filiais: await filiais.condicao(req, 'S.FILIAL_ID'),
		podeOutros: p.outros, podeVeiculo: p.veiculo, podeValor: p.aprovar,
		filialLiberada: (f) => filiais.liberada(req, f), visivelConta: (c) => contasAcesso.visivel(req, c),
	};
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(String(v ?? ''))) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((x) => x > 0);

async function gravarLogs(req, logs) {
	for (const [acao, texto] of logs || []) await auditoria.logDesktop(req, acao, texto);
}

const br = viagem.regras.br;
const quando = (d, h) => (d ? `${br(d)}${h ? ` ${h}` : ''}` : '');
const moeda = (v) => b.moeda(v);
const paraLog = (s) => s && ({
	empresa: `${s.empresa} - ${s.empresa_nome}`, solicitante: `${s.colaborador} - ${s.colaborador_nome}`, destino: s.destino,
	saida: quando(s.data_saida, s.hora_saida), retorno: quando(s.data_retorno, s.hora_retorno), adiantamento: s.solicita_adiantamento === 'S' ? 'Sim' : 'Não',
	veiculo: s.solicita_veiculo === 'S' ? (s.veiculo_descricao || 'Sim') : 'Não', valor: moeda(s.valor_total),
	plano: s.plano ? `${s.plano} - ${s.plano_nome}` : '', centro: s.centro ? `${s.centro} - ${s.centro_nome}` : '', situacao: s.status_texto,
	motivo: s.motivo_rejeicao, pagamento: s.pagamento ? String(s.pagamento) : '', observacao: s.observacao,
});
const rotulo = (s) => `N.º ${s.codigo} - ${s.colaborador_nome} - ${s.destino}`;

async function registrar(req, r, acao) {
	await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao, antes: paraLog(r.antes), depois: paraLog(r.depois), descricao: rotulo(r.depois || r.antes) });
	await gravarLogs(req, r.logs);
}

module.exports.opcoes = rota([], 'carregar as opções da solicitação de viagem', async (req, res) => {
	const [pode, despesas, empresas, usuario] = await Promise.all([
		poderes(req), viagem.despesas(), viagem.empresas(await filiais.condicao(req, 'E.FILIAL')),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :u`, { u: Number(req.userId) || 0 }),
	]);
	res.json({
		hoje: b.agora().data, status: viagem.regras.STATUS, limites: viagem.regras.LIMITES, despesas, empresas,
		usuario: usuario[0] ? { codigo: Number(usuario[0].codigo), nome: usuario[0].nome || '' } : { codigo: Number(req.userId) || 0, nome: '' },
		pode,
	});
});

module.exports.filtros = rota([], 'carregar os filtros avançados', async (req, res) => {
	const c = viagem.catalogo;
	res.json({ campos: catalogoPublico(c.campos()), atalhos: c.ATALHOS });
});

module.exports.index = rota([], 'carregar as solicitações de viagem', async (req, res) => {
	const catalogo = viagem.catalogo.colunas();
	const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
	res.json(await viagem.listar(req.query, await acessoDe(req), { extras: pedidas.filter((c) => catalogo[c].sql) }));
});

module.exports.read = rota([], 'carregar a solicitação de viagem', async (req, res) => {
	const s = await viagem.ler(codigoDe(req.params.id), await acessoDe(req));
	if (!s) return res.status(404).json({ message: 'Solicitação de viagem não encontrada.' });
	return res.json(s);
});

async function gravar(req, res, codigo) {
	const r = await viagem.salvar(req.body || {}, await acessoDe(req), codigo);
	await registrar(req, r, codigo ? 'A' : 'I');
	res.status(codigo ? 200 : 201).json({
		codigo: r.codigo, valor_total: r.depois.valor_total,
		message: codigo ? 'Solicitação de viagem alterada.' : `Solicitação de viagem N.º ${r.codigo} cadastrada. Ela aguarda a aprovação.`,
	});
}

module.exports.create = rota(['solicitar'], 'gravar a solicitação de viagem', (req, res) => gravar(req, res, 0));
module.exports.update = rota(['solicitar'], 'alterar a solicitação de viagem', (req, res) => gravar(req, res, codigoDe(req.params.id)));

module.exports.aprovar = rota(['aprovar'], 'aprovar a solicitação de viagem', async (req, res) => {
	const r = await viagem.aprovar(codigoDe(req.params.id), req.body || {}, await acessoDe(req));
	await registrar(req, r, 'A');
	const partes = [`Solicitação de viagem N.º ${r.codigo} aprovada.`];
	if (r.pagamento) partes.push(`Adiantamento de R$ ${moeda(r.depois.valor_total)} lançado no contas a pagar (título ${r.pagamento}, já pago).`);
	if (r.fornecedor && r.fornecedor.criado) partes.push(`O fornecedor ${r.fornecedor.codigo} foi cadastrado com os dados do solicitante.`);
	res.json({ codigo: r.codigo, pagamento: r.pagamento, fornecedor: r.fornecedor, message: partes.join(' ') });
});

module.exports.rejeitar = rota(['aprovar'], 'rejeitar a solicitação de viagem', async (req, res) => {
	const r = await viagem.rejeitar(codigoDe(req.params.id), (req.body || {}).motivo, await acessoDe(req));
	await registrar(req, r, 'A');
	res.json({ codigo: r.codigo, message: `Solicitação de viagem N.º ${r.codigo} rejeitada.` });
});

module.exports.estornar = rota(['aprovar'], 'estornar a solicitação de viagem', async (req, res) => {
	const r = await viagem.estornar(codigoDe(req.params.id), await acessoDe(req));
	await registrar(req, r, 'A');
	res.json({ codigo: r.codigo, message: `Solicitação de viagem N.º ${r.codigo} voltou para "Aguardando".` });
});

module.exports.delete = rota(['solicitar'], 'excluir a solicitação de viagem', async (req, res) => {
	const { excluidas, logs } = await viagem.excluir(codigosDe(req.params.id), await acessoDe(req));
	for (const s of excluidas) await auditoria.registrar(req, { ...LOG, registroId: s.codigo, acao: 'E', antes: paraLog(s), descricao: rotulo(s) });
	await gravarLogs(req, logs);
	res.json({ excluidas: excluidas.length, message: excluidas.length > 1 ? `${excluidas.length} solicitações de viagem excluídas.` : 'Solicitação de viagem excluída.' });
});

module.exports.PERMISSOES = PERMISSOES;
