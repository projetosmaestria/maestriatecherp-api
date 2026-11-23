const Op = require('sequelize').Op;
const ProdSetor = require('../../models/compra/produto_setor');
const helper = require('../../utils/helper.util');
const localProduto = require('../../services/enderecamento/local_produto');
const banco = require('../../services/enderecamento/banco');
const filiais = require('../../utils/filiais_usuario');

/*
 * GET /prod_setor/saldos?setor=&produtos=1,2,3 — saldo de cada produto no setor de estoque, { data: { produto: saldo } }
 * (ESTOQUE × fator da linha, fator 0 vale 1; produto sem linha no setor vem com 0, sem 404). Usado pela tela de
 * Endereços (prévia, Produtos neste endereço e formulário). Setor de empresa não liberada: 404. Até 500 produtos.
 */
module.exports.saldos = async function(req, res) {
	try {
		const setor = Number(helper.verificarDecodificarPk(req.query.setor)) || 0;
		const produtos = [...new Set(String(req.query.produtos || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter((v) => v > 0))].slice(0, 500);
		if (!(setor > 0)) return res.status(422).json({ success: false, message: 'Informe o setor de estoque.' });
		const [s] = await banco.consultar(`SELECT CODIGO, FILIAL FROM ${banco.PRI()}.setores WHERE CODIGO = :setor`, { setor });
		if (!s || !(await filiais.liberada(req, s.FILIAL))) return res.status(404).json({ success: false, message: 'Setor de estoque não encontrado.' });
		const data = Object.fromEntries(produtos.map((p) => [p, 0]));
		if (produtos.length) {
			const linhas = await banco.consultar(`SELECT PRODUTO produto, SUM(ESTOQUE * IF(FATOR_QTDE > 0, FATOR_QTDE, 1)) saldo FROM ${banco.PRI()}.prod_setor
				WHERE SETOR = :setor AND PRODUTO IN (:produtos) GROUP BY PRODUTO`, { setor, produtos });
			for (const l of linhas) data[Number(l.produto)] = Number(l.saldo) || 0;
		}
		res.json({ success: true, data });
	} catch (erro) {
		console.error('Erro ao consultar os saldos do setor:', erro);
		res.status(500).json({ success: false, message: 'Erro ao consultar os saldos do setor.' });
	}
};

module.exports.findByProdutoSetor = async function(req, res) {
    try {
        const { produto, setor } = req.params; 

        if (!produto || !setor) {
            return res.status(400).json({ 
                success: false,
                message: "Parâmetros 'produto' e 'setor' são obrigatórios" 
            });
        }

        const registro = await ProdSetor.findOne({
            where: {
                produto: parseInt(produto),
                setor: parseInt(setor)
            },
            raw: true
        });

        if (!registro) {
            return res.status(404).json({ 
                success: false,
                message: "Registro não encontrado",
                data: null
            });
        }

        res.json({
            success: true,
            data: registro
        });
    } catch (error) {
        console.error("Erro ao buscar prod_setor:", error);
        res.status(500).json({
            success: false,
            message: "Erro no servidor",
            error: error.message
        });
    }
};

module.exports.index = async function(req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "codigo";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, nome: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}

	let prod_setor = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("empresa.")) {
		campo = campo.split(".")[1];
		order_obj = [[Empresa, campo, ordem]];
    }
	if (limit == -1)
		prod_setor = await ProdSetor.findAll({ where: where, order: order_obj });
	else
    prod_setor = await ProdSetor.findAll({ where: where, offset: offset, limit: limit, order: order_obj});

	const prod_setor_count = await ProdSetor.count({ where });
	res.json({ "total": prod_setor_count, "data": prod_setor });
}

module.exports.read = async function(req, res) {
    const prod_setor = await ProdSetor.findOne({ 
        where: { 
            codigo: helper.verificarDecodificarPk(req.params.id) 
        },
        raw: true
    });

    if (!prod_setor) {
        return res.status(404).json({
            success: false,
            message: "Registro não encontrado"
        });
    }

    res.json({
        success: true,
        data: prod_setor
    });
}


/*
 * Cadastro genérico de prod_setor: só os dados da linha (local do produto, estoque mínimo). O SALDO (ESTOQUE) nunca
 * é gravado aqui — toda alteração de estoque passa pela rotina única (services/estoque/movimento.js). O local do
 * produto passa pela rotina do local (services/enderecamento/local_produto.js), que grava o histórico
 * (prod_setor_historico) como o desktop.
 */
const CAMPOS_LIVRES = ['local_produto', 'estoque_minimo'];
// Gravação (POST/PUT) com a permissão do desktop "Altera Local do Produto" (009.42); supervisor e restrito passam
const PERMISSAO_LOCAL = '009.42';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const semPermissao = (res) => res.status(403).json({
	success: false,
	message: `Você não tem permissão para alterar o local do produto no setor.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Altera Local do Produto (${PERMISSAO_LOCAL})</small>`,
});
const SEM_SALDO = 'O saldo do estoque (estoque) não é gravado por esta rota: use o movimento da tela de origem (nota, lote de montagem, produção, acerto), que passa pela rotina de estoque.';
const informouSaldo = (item) => item && Object.prototype.hasOwnProperty.call(item, 'estoque') && item.estoque !== null && item.estoque !== '';

module.exports.create = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_LOCAL, req.userId)) return semPermissao(res);
	try {
		const body = req.body || {};
		if (informouSaldo(body) && Number(body.estoque) !== 0) return res.status(422).json({ message: SEM_SALDO, problemas: [{ campo: 'estoque' }] });
		const produto = Number(body.produto) || 0;
		const setor = Number(body.setor) || 0;
		if (!produto || !setor) return res.status(422).json({ message: 'Informe o produto e o setor.' });
		const existe = await ProdSetor.findOne({ where: { produto, setor }, raw: true });
		if (existe) return res.status(409).json({ message: `O produto ${produto} já está no setor ${setor}.`, data: existe });
		const dados = { produto, setor, estoque: 0, local_produto: String(body.local_produto || ''), estoque_minimo: Number(body.estoque_minimo) || 0 };
		// Unidade de entrada do produto na linha, como o cadastro de produtos do desktop
		const [ent] = await require('../../databases/sq_principal').query(`SELECT CODIGO, FATOR_QTDE FROM ${require('../../utils/banco_empresa').banco('publico')}.unid_prod WHERE PRODUTO = :produto AND PADR_ENT = 'S' ORDER BY ITEM LIMIT 1`, { replacements: { produto }, type: 'SELECT' });
		if (ent) Object.assign(dados, { id_unid_prod: ent.CODIGO, fator_qtde: Number(ent.FATOR_QTDE) || 1 });
		const prod_setor = await ProdSetor.create({ ...dados, local_produto: localProduto.limitar(dados.local_produto) });
		if (localProduto.limitar(dados.local_produto)) {
			await localProduto.historico({ setor, produto, usuario: req.userId, anterior: '', atual: dados.local_produto });
		}
		res.json(prod_setor);
	} catch (erro) {
		console.error('Erro ao incluir prod_setor:', erro);
		res.status(500).json({ message: 'Erro ao incluir o produto no setor.' });
	}
}

module.exports.update = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_LOCAL, req.userId)) return semPermissao(res);
	try {
		const lista = Array.isArray(req.body) ? req.body : [req.body || {}];
		if (lista.some(informouSaldo)) return res.status(422).json({ success: false, message: SEM_SALDO, problemas: [{ campo: 'estoque' }] });
		const resultados = [];
		for (const item of lista) {
			const where = item.codigo ? { codigo: helper.verificarDecodificarPk(item.codigo) } : { produto: Number(item.produto) || 0, setor: Number(item.setor) || 0 };
			const registro = await ProdSetor.findOne({ where });
			if (!registro) { resultados.push({ produto: item.produto, setor: item.setor, success: false, message: 'Produto não encontrado no setor.' }); continue; }
			const dados = {};
			CAMPOS_LIVRES.forEach((c) => { if (item[c] !== undefined && c !== 'local_produto') dados[c] = Number(item[c]) || 0; });
			if (Object.keys(dados).length) await registro.update(dados);
			if (item.local_produto !== undefined) {
				await localProduto.gravar({ linha: Number(registro.getDataValue('codigo')), local: item.local_produto, usuario: req.userId });
			}
			resultados.push({ produto: registro.produto, setor: registro.setor, success: true });
		}
		const todos = resultados.every((r) => r.success);
		res.status(todos ? 200 : 207).json({ success: todos, message: todos ? 'Dados atualizados.' : 'Alguns registros não foram encontrados.', results: resultados });
	} catch (erro) {
		console.error('Erro ao atualizar prod_setor:', erro);
		res.status(500).json({ success: false, message: 'Erro interno no servidor' });
	}
};

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	const list_ids = String(id).split(',').map((v) => helper.verificarDecodificarPk(v));
	try {
		// Só linhas zeradas: com saldo, a linha guarda estoque e não pode sumir sem movimento
		const comSaldo = await ProdSetor.findAll({ where: { codigo: { [Op.in]: list_ids }, estoque: { [Op.ne]: 0 } }, raw: true });
		if (comSaldo.length) {
			return res.status(409).json({
				message: `Linha(s) com saldo em estoque não são removidas: ${comSaldo.map((l) => `produto ${l.produto} no setor ${l.setor} (saldo ${Number(l.estoque)})`).join('; ')}. Nada foi removido.`,
				bloqueados: comSaldo.map((l) => ({ codigo: l.codigo, produto: l.produto, setor: l.setor, estoque: Number(l.estoque) })),
			});
		}
		const num = await ProdSetor.destroy({ where: { codigo: { [Op.in]: list_ids }, estoque: 0 } });
		res.send({ message: num > 0 ? `Produto(s) removido(s) do setor: ${id}.` : `Registro(s) ${id} não encontrado(s).` });
	} catch (err) {
		res.status(500).send({ message: 'Erro na remoção do(s) registro(s) ' + id });
	}
}
