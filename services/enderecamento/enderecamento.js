const Enderecamento = require('../../models/enderecamento/enderecamento');
const Empresa = require('../../models/parametro/empresa');
const EnderecamentoArea = require('../../models/enderecamento/enderecamento_area');
const EnderecamentoSetor = require('../../models/enderecamento/enderecamento_setor');

module.exports.list = async params => {
    try {
        const { Op } = require('sequelize');
        let where = {};
        let options = {
            include: [
                { model: Empresa, as: 'empresa', attributes: ['codigo', 'razao_social', 'nome_fantasia'] },
                { model: EnderecamentoArea, as: 'area' },
                { model: EnderecamentoSetor, as: 'setor' }
            ]
        };

        // Paginação
        if (params.offset) options.offset = parseInt(params.offset);
        if (params.limit) options.limit = parseInt(params.limit);

        // Filtros básicos
        if (params.codigo) where.codigo = params.codigo;
        if (params.id_filial) where.id_filial = params.id_filial;
        if (params.id_area) where.id_area = params.id_area;
        if (params.id_setor) where.id_setor = params.id_setor;
        
        if (params.ativo !== undefined && params.ativo !== '') {
            where.ativo = (params.ativo === 'true' || params.ativo === '1' || params.ativo === true || params.ativo === 'S');
        }

        // Busca por texto
        if (params.texto) {
            where.nome = { [Op.like]: `%${params.texto}%` };
        }

        // Ordenação
        if (params.ordem) {
            try {
                const ordemArr = JSON.parse(params.ordem);
                if (Array.isArray(ordemArr) && ordemArr.length > 0 && ordemArr[0].campo) {
                    options.order = [[ordemArr[0].campo, ordemArr[0].ordem || 'ASC']];
                }
            } catch (e) {
                // Se falhar o parse, ignora ordenação customizada
            }
        }

        if (!options.order) {
            options.order = [['nome', 'ASC']];
        }

        options.where = where;

        const result = await Enderecamento.findAll(options);

        const data = result.map(item => {
            const plainItem = item.get({ plain: true });
            plainItem.id_filial = plainItem.empresa;
            plainItem.id_area = plainItem.area;
            plainItem.id_setor = plainItem.setor;
            delete plainItem.empresa;
            delete plainItem.area;
            delete plainItem.setor;
            return plainItem;
        });

        return {
            data: data
        };
    } catch (error) {
        console.error('Erro ao listar endereçamentos:', error);
        throw error;
    }
};

module.exports.getById = async id => {
    try {
        const item = await Enderecamento.findByPk(id, {
            include: [
                { model: Empresa, as: 'empresa', attributes: ['codigo', 'razao_social', 'nome_fantasia'] },
                { model: EnderecamentoArea, as: 'area' },
                { model: EnderecamentoSetor, as: 'setor' }
            ]
        });

        if (!item) return null;

        const data = item.get({ plain: true });
        data.id_filial = data.empresa;
        data.id_area = data.area;
        data.id_setor = data.setor;
        delete data.empresa;
        delete data.area;
        delete data.setor;

        return data;
    } catch (error) {
        console.error('Erro ao buscar endereçamento:', error);
        throw error;
    }
};

module.exports.create = async data => {
    try {
        if (data.qtd_minima === undefined || data.qtd_minima === null || data.qtd_minima === '') {
            throw new Error('A quantidade mínima é obrigatória');
        }
        if (data.qtd_maxima === undefined || data.qtd_maxima === null || data.qtd_maxima === '') {
            throw new Error('A quantidade máxima é obrigatória');
        }
        return await Enderecamento.create(data);
    } catch (error) {
        console.error('Erro ao criar endereçamento:', error);
        throw error;
    }
};

module.exports.update = async (id, data) => {
    try {
        const enderecamento = await Enderecamento.findByPk(id);
        if (!enderecamento) throw new Error('Endereçamento não encontrado');

        if (data.qtd_minima !== undefined && (data.qtd_minima === null || data.qtd_minima === '')) {
            throw new Error('A quantidade mínima não pode ser vazia');
        }
        if (data.qtd_maxima !== undefined && (data.qtd_maxima === null || data.qtd_maxima === '')) {
            throw new Error('A quantidade máxima não pode ser vazia');
        }

        return await enderecamento.update(data);
    } catch (error) {
        console.error('Erro ao atualizar endereçamento:', error);
        throw error;
    }
};

module.exports.delete = async id => {
    try {
        const enderecamento = await Enderecamento.findByPk(id);
        if (!enderecamento) throw new Error('Endereçamento não encontrado');
        return await enderecamento.destroy();
    } catch (error) {
        console.error('Erro ao deletar endereçamento:', error);
        throw error;
    }
};
