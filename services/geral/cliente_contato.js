const Op = require('sequelize').Op;
const ClienteContato = require('../../models/geral/cliente_contato');
const helper = require('../../utils/helper.util');

module.exports.list = async function (params) {
    try {
        let where = [];

        if (params.cliente || params.cliente_id) {
            const clienteId = helper.verificarDecodificarPk(params.cliente || params.cliente_id);
            where.push({ cliente_id: clienteId });
        }

        if (params.ativo) {
            where.push({ ativo: params.ativo });
        } else {
            where.push({ ativo: 'S' });
        }

        if (params.texto) {
            where = helper.tratarBuscaTextoOuCodigo(params.texto, ['codigo', 'nome', 'identificador', 'endereco', 'cidade', 'bairro', 'email', 'telefone'], where);
        }

        const contatos = await ClienteContato.findAll({
            where: where.length > 0 ? { [Op.and]: where } : {},
            order: [['sequencia', 'ASC'], ['codigo', 'ASC']]
        });

        let lista = [];
        for (let i = 0; i < contatos.length; i++) {
            lista.push(contatos[i].dataValues);
        }

        return lista;
    } catch (erro) {
        console.error("Erro ao listar contatos/endereços do cliente:", erro);
        throw erro;
    }
};

module.exports.details = async function (params) {
    try {
        const codigo = helper.verificarDecodificarPk(params.codigo);
        const contato = await ClienteContato.findOne({ where: { codigo } });
        if (contato) {
            return contato.dataValues;
        }
        return null;
    } catch (erro) {
        console.error("Erro ao obter detalhes do contato/endereço:", erro);
        throw erro;
    }
};

module.exports.create = async function (dados) {
    try {
        let clienteId = helper.verificarDecodificarPk(dados.cliente_id || dados.cliente || 0);
        dados.cliente_id = parseInt(clienteId, 10) || 0;

        if (!dados.sequencia || dados.sequencia === 0 || dados.sequencia === '0') {
            const maxSeq = await ClienteContato.max('sequencia', { where: { cliente_id: dados.cliente_id } });
            dados.sequencia = (parseInt(maxSeq, 10) || 0) + 1;
        } else {
            dados.sequencia = parseInt(dados.sequencia, 10) || 1;
        }

        if (!dados.data_nasc || dados.data_nasc === '' || dados.data_nasc === '0000-00-00') {
            dados.data_nasc = '1899-12-30';
        }

        if (dados.setor === undefined || dados.setor === null) {
            dados.setor = '';
        } else {
            dados.setor = String(dados.setor).trim();
        }

        dados.ativo = dados.ativo || 'S';
        dados.comprador = dados.comprador || 'N';
        dados.receber_catalogo = dados.receber_catalogo || 'N';
        dados.pais = dados.pais || '1058';
        dados.sincronizado = dados.sincronizado || 0;
        dados.cno = dados.cno || null;
        dados.cno_destacar_nfe = dados.cno_destacar_nfe || 'N';
        dados.cni = dados.cni || null;
        dados.cni_destacar_nfe = dados.cni_destacar_nfe || 'N';
        dados.codigo_cidade_ibge = parseInt(dados.codigo_cidade_ibge, 10) || 0;

        const novoContato = await ClienteContato.create(dados);
        return novoContato.dataValues;
    } catch (erro) {
        console.error("Erro ao criar contato/endereço do cliente:", erro);
        throw erro;
    }
};

module.exports.update = async function (dados) {
    try {
        const codigo = helper.verificarDecodificarPk(dados.codigo);
        const contato = await ClienteContato.findOne({ where: { codigo } });

        if (!contato) {
            throw new Error(`Contato com código ${codigo} não encontrado.`);
        }

        if (dados.cliente_id || dados.cliente) {
            dados.cliente_id = parseInt(helper.verificarDecodificarPk(dados.cliente_id || dados.cliente), 10);
        }

        if (!dados.data_nasc || dados.data_nasc === '' || dados.data_nasc === '0000-00-00') {
            dados.data_nasc = '1899-12-30';
        }

        if (dados.setor !== undefined) {
            dados.setor = (dados.setor === null) ? '' : String(dados.setor).trim();
        }

        await contato.update(dados);
        return contato.dataValues;
    } catch (erro) {
        console.error("Erro ao atualizar contato/endereço do cliente:", erro);
        throw erro;
    }
};

module.exports.delete = async function (ids) {
    try {
        let decodificados = ids.map(id => helper.verificarDecodificarPk(id));
        return await ClienteContato.destroy({ where: { codigo: { [Op.in]: decodificados } } });
    } catch (erro) {
        console.error("Erro ao excluir contato/endereço do cliente:", erro);
        throw erro;
    }
};
