const { Op } = require('sequelize');
const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
const CaixaCarrinhoHistorico = require('../../models/vendas/caixa_carrinho_historico');
const Colaborador = require('../../models/vendas/colaborador');
const Pedido = require('../../models/vendas/pedido');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

module.exports.listar = async function (params) {
    try {
        const where = {};
        if (params.empresa_id) {
            where.empresa_id = parseInt(helper.verificarDecodificarPk(params.empresa_id), 10);
        }
        if (params.ativo && params.ativo !== '') {
            where.ativo = params.ativo;
        }
        if (params.situacao && params.situacao !== '') {
            where.situacao = params.situacao;
        }

        if (params.data_inicial && params.data_final) {
            where.data_cadastro = { [Op.between]: [`${params.data_inicial} 00:00:00`, `${params.data_final} 23:59:59`] };
        }

        if (params.texto && String(params.texto).trim() !== '') {
            const txt = String(params.texto).trim();
            where[Op.or] = [
                { codigo: { [Op.like]: `%${txt}%` } },
                { nome: { [Op.like]: `%${txt}%` } }
            ];
        }

        let order = [['id', 'DESC']];
        if (params.ordem) {
            try {
                const ordens = typeof params.ordem === 'string' ? JSON.parse(params.ordem) : params.ordem;
                if (Array.isArray(ordens) && ordens.length > 0 && ordens[0].campo) {
                    order = [[ordens[0].campo, (ordens[0].ordem || 'ASC').toUpperCase()]];
                }
            } catch (e) {}
        }

        const offset = parseInt(params.offset, 10) || 0;
        const limit = params.limit !== undefined && parseInt(params.limit, 10) !== -1 ? parseInt(params.limit, 10) : 100;

        const { count, rows } = await CaixaCarrinho.findAndCountAll({
            where,
            offset: offset,
            limit: limit,
            order: order
        });

        // Enriquecer dados dos caixas com informações do usuário atual se em uso
        const prefix = process.env.DB_PREFIX || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        const caixas = [];
        for (const item of rows) {
            const c = item.toJSON();
            if (c.usuario_atual_id && c.usuario_atual_id > 0) {
                try {
                    const usuario = await Colaborador.findOne({
                        where: { codigo: c.usuario_atual_id },
                        attributes: ['codigo', 'nome', 'apelido']
                    });
                    c.usuario_atual = usuario ? usuario.dataValues : null;
                } catch (e) {
                    c.usuario_atual = null;
                }
            } else {
                c.usuario_atual = null;
            }
            caixas.push(c);
        }

        return {
            total: count,
            data: caixas
        };
    } catch (erro) {
        console.error("Erro ao listar caixas/carrinhos:", erro);
        throw erro;
    }
};

module.exports.obterPorId = async function (id) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(id), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw new Error("Caixa/carrinho não encontrado.");
        }

        const dados = caixa.toJSON();
        if (dados.usuario_atual_id && dados.usuario_atual_id > 0) {
            const usuario = await Colaborador.findOne({
                where: { codigo: dados.usuario_atual_id },
                attributes: ['codigo', 'nome', 'apelido']
            });
            dados.usuario_atual = usuario ? usuario.dataValues : null;
        }

        return dados;
    } catch (erro) {
        console.error("Erro ao obter caixa por ID:", erro);
        throw erro;
    }
};

module.exports.buscarPorCodigo = async function (codigo, empresaId) {
    try {
        const cod = String(codigo || '').trim();
        if (!cod) {
            throw new Error("Código ou QR Code não informado.");
        }

        const where = {
            codigo: cod,
            ativo: 'S'
        };
        if (empresaId) {
            where.empresa_id = parseInt(helper.verificarDecodificarPk(empresaId), 10);
        }

        const caixa = await CaixaCarrinho.findOne({ where });
        if (!caixa) {
            throw new Error(`Caixa/carrinho com código '${cod}' não foi encontrado ou está inativo.`);
        }

        const dados = caixa.toJSON();
        if (dados.usuario_atual_id && dados.usuario_atual_id > 0) {
            const usuario = await Colaborador.findOne({
                where: { codigo: dados.usuario_atual_id },
                attributes: ['codigo', 'nome', 'apelido']
            });
            dados.usuario_atual = usuario ? usuario.dataValues : null;
        }

        return dados;
    } catch (erro) {
        console.error("Erro ao buscar caixa por código:", erro);
        throw erro;
    }
};

module.exports.criar = async function (dados) {
    try {
        const empresaId = parseInt(helper.verificarDecodificarPk(dados.empresa_id), 10);
        const codigo = String(dados.codigo || '').trim();
        const nome = String(dados.nome || '').trim();

        if (!empresaId || isNaN(empresaId)) {
            throw new Error("Identificador da empresa obrigatório.");
        }
        if (!codigo) {
            throw new Error("Código/QR Code do caixa obrigatório.");
        }
        if (!nome) {
            throw new Error("Nomenclatura/Nome do caixa obrigatório.");
        }

        const jaExiste = await CaixaCarrinho.findOne({
            where: { empresa_id: empresaId, codigo: codigo }
        });
        if (jaExiste) {
            throw new Error(`Já existe um caixa/carrinho cadastrado com o código '${codigo}'.`);
        }

        const novo = await CaixaCarrinho.create({
            empresa_id: empresaId,
            codigo: codigo,
            nome: nome,
            situacao: dados.situacao || 'LIVRE',
            ativo: dados.ativo || 'S',
            data_cadastro: new Date(),
            data_alteracao: new Date()
        });

        return {
            success: true,
            message: "Caixa/carrinho cadastrado com sucesso.",
            data: novo.dataValues
        };
    } catch (erro) {
        console.error("Erro ao criar caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.atualizar = async function (id, dados) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(id), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw new Error("Caixa/carrinho não encontrado.");
        }

        if (dados.codigo && String(dados.codigo).trim() !== '') {
            const novoCodigo = String(dados.codigo).trim();
            const existeOutro = await CaixaCarrinho.findOne({
                where: {
                    empresa_id: caixa.empresa_id,
                    codigo: novoCodigo,
                    id: { [Op.ne]: idCaixa }
                }
            });
            if (existeOutro) {
                throw new Error(`Já existe outro caixa/carrinho cadastrado com o código '${novoCodigo}'.`);
            }
            caixa.codigo = novoCodigo;
        }

        if (dados.nome && String(dados.nome).trim() !== '') {
            caixa.nome = String(dados.nome).trim();
        }
        if (dados.situacao) {
            caixa.situacao = dados.situacao;
        }
        if (dados.ativo) {
            caixa.ativo = dados.ativo;
        }
        caixa.data_alteracao = new Date();

        await caixa.save();

        return {
            success: true,
            message: "Caixa/carrinho atualizado com sucesso.",
            data: caixa.dataValues
        };
    } catch (erro) {
        console.error("Erro ao atualizar caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.remover = async function (id) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(id), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw new Error("Caixa/carrinho não encontrado.");
        }

        // Se estiver em uso, não permite remover
        if (caixa.situacao === 'EM_USO') {
            throw new Error("Não é possível remover um caixa/carrinho que está atualmente em uso.");
        }

        // Inativa logicamente para preservar histórico
        caixa.ativo = 'N';
        caixa.data_alteracao = new Date();
        await caixa.save();

        return {
            success: true,
            message: "Caixa/carrinho inativado com sucesso."
        };
    } catch (erro) {
        console.error("Erro ao remover caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.vincular = async function (dados, usuarioId) {
    try {
        const codigoOuId = dados.codigo || dados.caixa_id;
        const idUsuario = parseInt(usuarioId || dados.usuario_id || 0, 10);
        const idPedido = dados.pedido_id ? parseInt(helper.verificarDecodificarPk(dados.pedido_id), 10) : null;
        const idEmpresa = dados.empresa_id ? parseInt(helper.verificarDecodificarPk(dados.empresa_id), 10) : null;

        if (!codigoOuId) {
            throw new Error("Código ou ID do caixa/carrinho não informado.");
        }
        if (!idUsuario || idUsuario <= 0) {
            throw new Error("Usuário não identificado.");
        }

        let where = {};
        if (typeof codigoOuId === 'number' || /^\d+$/.test(String(codigoOuId))) {
            where[Op.or] = [
                { id: parseInt(codigoOuId, 10) },
                { codigo: String(codigoOuId).trim() }
            ];
        } else {
            where.codigo = String(codigoOuId).trim();
        }

        if (idEmpresa) {
            where.empresa_id = idEmpresa;
        }

        const caixa = await CaixaCarrinho.findOne({ where });
        if (!caixa) {
            throw new Error(`Caixa/carrinho '${codigoOuId}' não foi encontrado.`);
        }

        if (caixa.ativo !== 'S') {
            throw new Error(`O caixa/carrinho '${caixa.nome}' está inativo.`);
        }

        // Se o caixa já estiver em uso por OUTRO usuário
        if (caixa.situacao === 'EM_USO' && caixa.usuario_atual_id && caixa.usuario_atual_id !== idUsuario) {
            let nomeUsuario = `ID #${caixa.usuario_atual_id}`;
            try {
                const u = await Colaborador.findOne({ where: { codigo: caixa.usuario_atual_id }, attributes: ['nome'] });
                if (u && u.nome) nomeUsuario = u.nome;
            } catch (_) {}
            throw new Error(`O caixa/carrinho '${caixa.nome}' já está em uso pelo usuário ${nomeUsuario}.`);
        }

        // Atualiza vínculo
        caixa.situacao = 'EM_USO';
        caixa.usuario_atual_id = idUsuario;
        if (idPedido) {
            caixa.pedido_atual_id = idPedido;
        }
        caixa.data_vinculo = new Date();
        caixa.data_alteracao = new Date();
        await caixa.save();

        return {
            success: true,
            message: `Caixa/carrinho '${caixa.nome}' vinculado com sucesso ao usuário.`,
            data: caixa.dataValues
        };
    } catch (erro) {
        console.error("Erro ao vincular caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.desvincular = async function (caixaId, usuarioId) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(caixaId), 10);
        const caixa = await CaixaCarrinho.findOne({ where: { id: idCaixa } });
        if (!caixa) {
            throw new Error("Caixa/carrinho não encontrado.");
        }

        caixa.situacao = 'LIVRE';
        caixa.usuario_atual_id = null;
        caixa.pedido_atual_id = null;
        caixa.data_vinculo = null;
        caixa.data_alteracao = new Date();
        await caixa.save();

        return {
            success: true,
            message: `Caixa/carrinho '${caixa.nome}' desvinculado e liberado com sucesso.`
        };
    } catch (erro) {
        console.error("Erro ao desvincular caixa/carrinho:", erro);
        throw erro;
    }
};

module.exports.obterHistorico = async function (caixaId) {
    try {
        const idCaixa = parseInt(helper.verificarDecodificarPk(caixaId), 10);
        const prefix = process.env.DB_PREFIX || 'homologacao';
        const dbPublico = `${prefix}_publico`;

        const sql = `
            SELECT 
                h.id AS id,
                h.caixa_id AS caixa_id,
                h.empresa_id AS empresa_id,
                h.usuario_id AS usuario_id,
                h.pedido_id AS pedido_id,
                h.data_inicio AS data_inicio,
                h.data_fim AS data_fim,
                h.status AS status,
                h.observacao AS observacao,
                h.data_cadastro AS data_cadastro,
                u.NOME AS usuario_nome,
                u.APELIDO AS usuario_apelido,
                p.ID_INTERNA AS pedido_id_interna,
                p.DATA_CADASTRO AS pedido_data,
                c.NOME AS cliente_nome
            FROM caixa_carrinho_historico h
            LEFT JOIN ${dbPublico}.cad_vend u ON u.CODIGO = h.usuario_id
            LEFT JOIN cad_orca p ON p.CODIGO = h.pedido_id
            LEFT JOIN ${dbPublico}.cad_clie c ON c.CODIGO = p.CLIENTE
            WHERE h.caixa_id = ?
            ORDER BY h.id DESC
        `;

        const [historico] = await database.query(sql, { replacements: [idCaixa] });

        return (historico || []).map(h => ({
            ...h,
            usuario_nome: h.usuario_nome || h.usuario_apelido || `Usuário #${h.usuario_id}`,
            pedido_id_encoded: helper.verificarCodificarPk(h.pedido_id)
        }));
    } catch (erro) {
        console.error("Erro ao consultar histórico do caixa/carrinho:", erro);
        throw erro;
    }
};
