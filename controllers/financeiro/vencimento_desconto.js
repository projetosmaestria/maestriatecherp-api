const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const vencDesc = require('../../services/financeiro/vencimento_desconto');

/*
 * Financeiro > Gestão de pessoal > Vencimentos/descontos: só a parte HTTP (permissão, leitura da requisição, resposta
 * e auditoria). As regras ficam em services/financeiro/vencimento_desconto/.
 * Permissões do item 139 como no desktop: Novo (139.02), Alterar (139.03) e Excluir (139.04). A tela exige a 139.01
 * (o menu do desktop confere) e a exportação a 139.05 (Relatórios), no front; a consulta da API fica livre, como a
 * busca de eventos que o cadastro de holerites do desktop abre (ConsultaVencDesc, sem permissão).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Pagamentos > Holerites > 139 - Vencimentos/descontos
const PERMISSAO = {
	novo: { codigo: '139.02', funcao: 'Novo (139.02)', acao: 'cadastrar' },
	alterar: { codigo: '139.03', funcao: 'Alterar (139.03)', acao: 'alterar' },
	excluir: { codigo: '139.04', funcao: 'Excluir (139.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Holerites &gt; 139 - Vencimentos/descontos';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_venc_desc',
	entidade: 'Vencimento/desconto',
	rotulos: { descricao: 'Descrição', tipo: 'Tipo', referencia: 'Referência', codigos: 'Códigos nos sistemas de folha' },
};
const paraLog = (e) => ({
	descricao: e.descricao,
	tipo: vencDesc.regras.TIPOS[e.tipo],
	referencia: e.referencia,
	codigos: e.referencias.map((r) => `${r.sistema_nome}: ${r.codigo} - ${r.descricao}`).join('; '),
});

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} vencimentos/descontos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof vencDesc.ErroVencDesc) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Vencimentos/descontos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /vencimento_desconto — listagem (texto, tipo, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await vencDesc.listar(req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os vencimentos/descontos');
	}
};

/** GET /vencimento_desconto/filtros — catálogo do filtro avançado, com os tipos e os sistemas de folha. */
module.exports.filtros = async function (req, res) {
	try {
		const opcoes = { tipo: vencDesc.catalogo.OPCOES_TIPO, sistema: await vencDesc.opcoesSistema() };
		const campos = catalogoPublico(vencDesc.catalogo.campos(), () => true)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos, atalhos: vencDesc.catalogo.ATALHOS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await vencDesc.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o vencimento/desconto');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { depois } = await vencDesc.salvar(null, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'I', depois: paraLog(depois), descricao: depois.descricao });
		res.status(201).json(depois);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o vencimento/desconto');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await vencDesc.salvar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o vencimento/desconto');
	}
};

/** DELETE /vencimento_desconto/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os usados em holerites). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await vencDesc.excluir(req.params.id);
		for (const e of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: e.codigo, acao: 'E', antes: paraLog(e), descricao: e.descricao });
			// Mesmo registro do desktop (VencDesc.pas) no log do sistema
			await auditoria.logDesktop(req, '3', `VENCIMENTO/DESCONTO - Cód.: ${e.codigo} / ${e.descricao}`);
		}
		res.json({ message: excluidos.length === 1 ? `${excluidos[0].descricao} excluído.` : `${excluidos.length} vencimentos/descontos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) vencimento(s)/desconto(s)');
	}
};
