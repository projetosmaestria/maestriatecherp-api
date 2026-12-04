const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/mapa_carga');

/*
 * Venda e Faturamento > Vendas > Mapa de carga (TForm_MapaCarga / TCad_MapaCarga / TRel_MapaCarga do desktop): só a
 * parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em services/vendas/mapa_carga.
 *
 *   GET    /mapa_carga                 listagem (356.01)
 *   GET    /mapa_carga/filtros         catálogo do filtro avançado e as opções da tela
 *   GET    /mapa_carga/pedidos         pedidos para o mapa (356.02 ou 356.03)
 *   GET    /mapa_carga/veiculos        veículos da transportadora (356.02 ou 356.03)
 *   GET    /mapa_carga/relatorio       relatório de mapas de carga (356.05)
 *   GET    /mapa_carga/:id             mapa completo (356.01)
 *   GET    /mapa_carga/:id/impressao   dados do Visualizar/imprimir (356.01)
 *   POST   /mapa_carga                 novo (356.02)
 *   PUT    /mapa_carga/:id             alterar (356.03)
 *   POST   /mapa_carga/:id/entregar    situação "Entregue" (356.06)
 *   POST   /mapa_carga/:id/aguardar    situação "Aguardando entrega" (356.06)
 *   DELETE /mapa_carga/:ids            excluir, tudo ou nada (356.04)
 */

const PERMISSOES = {
	consultar: ['356.01', 'Consultar', 'consultar os mapas de carga'],
	nova: ['356.02', 'Novo', 'criar mapas de carga'],
	alterar: ['356.03', 'Alterar', 'alterar mapas de carga'],
	excluir: ['356.04', 'Excluir', 'excluir mapas de carga'],
	relatorios: ['356.05', 'Relatórios', 'gerar relatórios de mapas de carga'],
	situacao: ['356.06', 'Alterar situação', 'alterar a situação dos mapas de carga'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 356 - Mapas de entrega';
const SEM_TABELA = 'Este banco ainda não tem os mapas de carga. Atualize o MaestriaTech desktop e abra a tela de novo.';

const ROTULOS = {
	situacao: 'Situação', responsavel: 'Responsável', vendedor: 'Vendedor', transportadora: 'Transportadora', veiculo: 'Veículo',
	caracteristica_peso: 'Característica de peso', caracteristica_volume: 'Característica de volume', observacao: 'Observação', pedidos: 'Pedidos (na ordem de entrega)',
};
const LOG = { tabela: 'mapa_carga', entidade: 'Mapa de carga', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}
/** Novo ou alterar: quem monta o mapa pode buscar pedidos e veículos. */
async function montaMapas(req, res) {
	return (await helper.verificarPermissao('356.02', req.userId)) || permitido(req, res, 'alterar');
}

const tabelaAusente = (e) => /mapa_carga/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Mapas de carga: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const nomeDe = (r) => `Mapa ${r.codigo} - ${r.texto_responsavel}`.slice(0, 200);

/** Mapa como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	return {
		situacao: r.texto_situacao, responsavel: r.texto_responsavel, vendedor: r.texto_vendedor, transportadora: r.texto_transportadora, veiculo: r.texto_veiculo || r.placa || '',
		caracteristica_peso: r.texto_caracteristica_peso || '', caracteristica_volume: r.texto_caracteristica_volume || '', observacao: r.observacao,
		pedidos: (r.pedidos || []).map((p) => p.codigo).join(', ').slice(0, 2000),
	};
}

module.exports.paraLog = paraLog;

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.listar(req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os mapas de carga');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const opcoes = servico.catalogo.opcoesFiltro();
		res.json({
			campos: catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: servico.catalogo.ATALHOS,
			tela: {
				situacoes: t.SITUACOES, situacoes_pedido: t.SITUACOES_PEDIDO, acoes: t.ACOES, modelos_impressao: t.MODELOS_IMPRESSAO,
				agrupamentos_relatorio: t.AGRUPAMENTOS_RELATORIO, tamanhos: servico.regras.TAMANHOS, ...(await servico.opcoes()),
			},
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções dos mapas de carga');
	}
};

module.exports.pedidos = async function (req, res) {
	if (!await montaMapas(req, res)) return;
	try {
		res.json(await servico.pedidosDisponiveis(req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar os pedidos');
	}
};

module.exports.veiculos = async function (req, res) {
	if (!await montaMapas(req, res)) return;
	try {
		res.json({ data: await servico.veiculos(req.query.transportadora) });
	} catch (erro) {
		responderErro(res, erro, 'buscar os veículos da transportadora');
	}
};

module.exports.relatorio = async function (req, res) {
	if (!await permitido(req, res, 'relatorios')) return;
	try {
		res.json(await servico.relatorio(req.query));
	} catch (erro) {
		responderErro(res, erro, 'gerar o relatório de mapas de carga');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Mapa de carga não encontrado.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o mapa de carga');
	}
};

module.exports.impressao = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.impressao(codigoDe(req.params.id), req.query);
		if (!r) return res.status(404).json({ message: 'Mapa de carga não encontrado.' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'montar a impressão do mapa de carga');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nomeDe(depois) });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Mapa de carga ${depois.codigo} gravado com ${depois.qtd_pedidos} pedido(s).` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o mapa de carga');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

const SITUACAO = { entregar: 'Mapa de carga marcado como entregue.', aguardar: 'Mapa de carga voltou a "Aguardando entrega".' };
module.exports.situacao = (acao) => async function (req, res) {
	if (!await permitido(req, res, 'situacao')) return;
	try {
		const { antes, depois, retirados } = await servico.mudarSituacao(codigoDe(req.params.id), acao);
		const outros = retirados.length ? ` Pedido(s) retirado(s) de outros mapas aguardando entrega: ${retirados.map((x) => `${x.pedido} (mapa ${x.mapa})`).join(', ')}.` : '';
		await auditoria.registrar(req, {
			...LOG, registroId: Number(depois.CODIGO), acao: 'A', descricao: `Mapa ${depois.CODIGO}`,
			antes: { situacao: t.SITUACOES[antes.SITUACAO] }, depois: { situacao: `${t.SITUACOES[depois.SITUACAO]}${outros}`.slice(0, 2000) },
		});
		res.json({ message: `${SITUACAO[acao]}${outros}`, situacao: depois.SITUACAO, retirados });
	} catch (erro) {
		responderErro(res, erro, 'mudar a situação do mapa de carga');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const r of excluidos) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: nomeDe(r) });
		res.json({ message: `${excluidos.length} mapa(s) de carga excluído(s); os pedidos ficaram livres para outro mapa.`, excluidos: excluidos.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os mapas de carga');
	}
};
