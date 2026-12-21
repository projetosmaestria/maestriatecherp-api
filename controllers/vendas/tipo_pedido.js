const { QueryTypes } = require('sequelize');
const TipoPedidoService = require('../../services/vendas/tipo_pedido');
const filtrosTipo = require('./tipo_pedido_filtros');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

// Cadastros > Colaboradores > Configurar Permissões > 432 - Tipos de Pedidos
// (em permissoes_funcoes o item aparece com o nome "Tipos de OS", mas a árvore de permissões e o desktop usam 432 para Tipos de Pedidos)
const PERMISSAO_NOVO = '432.02';
const PERMISSAO_ALTERAR = '432.03';
const PERMISSAO_EXCLUIR = '432.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 432 - Tipos de Pedidos';

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'tipos_pedidos',
	entidade: 'Tipo de pedido',
	rotulos: {
		tipo: 'Descrição', ativo: 'Situação', compras: 'Compras', vendas: 'Vendas',
		dias_parcela_faturamento: 'Dias para a parcela no faturamento', obrigatorio_anexo_pedido: 'Anexo obrigatório no pedido',
		site: 'Site', codigo_externo: 'Código externo',
	},
	ignorar: ['descricao', 'saxweb_id'],
};
const paraLog = (tipo) => {
	const dados = TipoPedidoService.paraTela(tipo);
	if (dados) dados.ativo = Number(dados.ativo) === 1 ? 'Ativo' : 'Inativo';
	return dados;
};

/*
 * Parâmetro do sistema OBRIGATORIO_ANEXO_PEDIDO (Parâmetros > Parâmetros do sistema > Transações, grades e tipos de
 * pedido > "Permitir exigir anexo no pedido"): com "Não", o desktop deixa a opção "Anexo obrigatório no pedido"
 * travada (CadTipoPedidos.pas, FormShow). A API recusa marcá-la; o que já está gravado continua como está.
 */
const AVISO_ANEXO = 'A opção "Anexo obrigatório no pedido" só pode ser marcada com o parâmetro "Permitir exigir anexo no pedido" ligado (Parâmetros &gt; Parâmetros do sistema &gt; Transações, grades e tipos de pedido)';
async function permiteExigirAnexo() {
	try {
		const [linha] = await principal.query('SELECT OBRIGATORIO_ANEXO_PEDIDO valor FROM parametros LIMIT 1', { type: QueryTypes.SELECT });
		return !!linha && linha.valor === 'S';
	} catch (erro) {
		return true; // banco sem a coluna: não há a regra
	}
}

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} tipos de pedido.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

function comCodigo(tipo) {
	const dados = TipoPedidoService.paraTela(tipo);
	if (dados) dados.codigo = helper.verificarCodificarPk(dados.codigo);
	return dados;
}

// A conexão do banco _publico não define fuso (grava em UTC): a data vai com o horário local nos campos UTC,
// para DATA_CADASTRO ficar com a hora local, como no desktop
function agora() {
	const d = new Date();
	return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
}

// Monta os dados gravados a partir do corpo, só com campos conhecidos; devolve a lista de problemas
function montarDados(body, criando) {
	const dados = {};
	const problemas = [];
	const simNao = (valor) => (valor === 'S' || valor === true ? 'S' : 'N');

	// Telas antigas enviavam "descricao"; a coluna é TIPO
	const descricao = body.descricao !== undefined ? body.descricao : body.tipo;
	if (criando || descricao !== undefined) {
		dados.tipo = String(descricao || '').trim();
		if (!dados.tipo) problemas.push('Informe a descrição');
		else if (dados.tipo.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
	}
	if (body.ativo !== undefined) dados.ativo = ['S', '1', 1, true].includes(body.ativo) ? 1 : 0;
	for (const campo of ['compras', 'vendas', 'obrigatorio_anexo_pedido', 'site']) {
		if (body[campo] !== undefined) dados[campo] = simNao(body[campo]);
	}
	if (criando && dados.compras !== 'S' && dados.vendas !== 'S') problemas.push('Marque se o tipo vale para compras, vendas ou ambos');
	if (body.dias_parcela_faturamento !== undefined) {
		const dias = body.dias_parcela_faturamento;
		dados.dias_parcela_faturamento = dias === '' || dias === null ? null : Number(dias);
		if (dados.dias_parcela_faturamento !== null && (!Number.isInteger(dados.dias_parcela_faturamento) || dados.dias_parcela_faturamento < 0 || dados.dias_parcela_faturamento > 999)) {
			problemas.push('Os dias para a parcela no faturamento devem ser um número de 0 a 999');
		}
	}
	if (body.codigo_externo !== undefined) {
		dados.codigo_externo = String(body.codigo_externo || '').trim();
		if (dados.codigo_externo.length > 10) problemas.push('O código externo deve ter até 10 caracteres');
	}

	return { dados, problemas };
}

/** GET /tipo_pedido — listagem (texto, ativo, uso, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function(req, res) {
	try {
		const resultado = await TipoPedidoService.list(req.query, { permitido: await filtrosTipo.permitido(req) });
		if (resultado.data === undefined) return res.json(resultado);
		res.json({ total: resultado.total, data: resultado.data.map(comCodigo) });
	} catch (erro) {
		if (erro instanceof TipoPedidoService.ErroListagem) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /tipo_pedido/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosTipo.catalogo(req, res);

module.exports.read = async function(req, res) {
	try {
		const tipo = await TipoPedidoService.details(helper.verificarDecodificarPk(req.params.id));
		if (!tipo) return res.status(404).json({ message: 'Tipo de pedido não encontrado.' });
		res.json(comCodigo(tipo));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (432.02)');

	const { dados, problemas } = montarDados(req.body || {}, true);
	try {
		if (dados.tipo && await TipoPedidoService.descricaoRepetida(dados.tipo)) problemas.push('Já existe um tipo de pedido com esta descrição');
		if (dados.obrigatorio_anexo_pedido === 'S' && !await permiteExigirAnexo()) problemas.push(AVISO_ANEXO);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		dados.ativo = dados.ativo === undefined ? 1 : dados.ativo;
		dados.data_cadastro = agora();
		const tipo = await TipoPedidoService.create(dados);
		await auditoria.registrar(req, { ...LOG, registroId: tipo.get('codigo'), acao: 'I', depois: paraLog(tipo), descricao: tipo.tipo });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TIPO_PEDIDO', Number(helper.verificarDecodificarPk(tipo.get('codigo'))));
		res.json(comCodigo(tipo));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (432.03)');

	// Código na URL (PUT /tipo_pedido/:id); telas antigas o enviavam no corpo (PUT /tipo_pedido/)
	const id = req.params.id || (req.body && req.body.codigo);
	const codigo = helper.verificarDecodificarPk(id);
	if (!codigo) return res.status(400).json({ message: 'Informe o código do tipo de pedido.' });

	const { dados, problemas } = montarDados(req.body || {}, false);
	try {
		const tipo = await TipoPedidoService.details(codigo);
		if (!tipo) return res.status(404).json({ message: `Tipo de pedido ${id} não encontrado.` });

		const compras = dados.compras || tipo.compras;
		const vendas = dados.vendas || tipo.vendas;
		if (compras !== 'S' && vendas !== 'S') problemas.push('Marque se o tipo vale para compras, vendas ou ambos');
		if (dados.tipo && await TipoPedidoService.descricaoRepetida(dados.tipo, tipo.codigo)) problemas.push('Já existe um tipo de pedido com esta descrição');
		if (dados.obrigatorio_anexo_pedido === 'S' && tipo.obrigatorio_anexo_pedido !== 'S' && !await permiteExigirAnexo()) problemas.push(AVISO_ANEXO);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const antes = paraLog(tipo);
		await tipo.update(dados);
		await auditoria.registrar(req, { ...LOG, registroId: tipo.get('codigo'), acao: 'A', antes, depois: paraLog(tipo), descricao: tipo.tipo });
		await require('../../services/integracao/mercos/enfileirar').aoGravar('TIPO_PEDIDO', Number(helper.verificarDecodificarPk(tipo.get('codigo'))));
		res.json(comCodigo(tipo));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (432.04)');

	const id = req.params.id;
	const codigos = String(id).split(',').map((valor) => helper.verificarDecodificarPk(valor));

	try {
		// Tipo em uso não pode ser excluído (tudo ou nada): o caminho é inativar
		const bloqueados = [];
		for (const codigo of codigos) {
			const usos = await TipoPedidoService.usos(codigo);
			if (!usos.length) continue;
			const tipo = await TipoPedidoService.details(codigo);
			bloqueados.push({ codigo: helper.verificarCodificarPk(codigo), nome: tipo ? tipo.tipo : '', usos });
		}
		if (bloqueados.length) {
			const lista = bloqueados.map((b) => `${b.nome || 'Tipo'} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
			return res.status(409).json({ message: `Nenhum tipo de pedido foi excluído. Em uso: ${lista}. Inative os tipos em uso ou desmarque-os e remova os demais.`, bloqueados });
		}

		const excluidos = [];
		for (const codigo of codigos) {
			const tipo = await TipoPedidoService.details(codigo);
			if (tipo) excluidos.push(tipo);
		}
		const codigosMercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('TIPO_PEDIDO', codigos);
		const num = await TipoPedidoService.delete(codigos);
		for (const antes of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: antes.get('codigo'), acao: 'E', antes: paraLog(antes), descricao: antes.tipo });
		}
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('TIPO_PEDIDO', codigosMercos);
		if (num > 0) return res.json({ message: `Tipo(s) de pedido ${id} removido(s).` });
		res.status(404).json({ message: `Tipo(s) de pedido ${id} não encontrado(s).` });
	} catch (erro) {
		if (erro && erro.name === 'SequelizeForeignKeyConstraintError') {
			return res.status(409).json({ message: 'Tipo de pedido em uso em outro módulo do MaestriaTech; inative-o em vez de excluir.' });
		}
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
