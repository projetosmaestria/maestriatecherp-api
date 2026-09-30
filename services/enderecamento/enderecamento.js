const Enderecamento = require('../../models/enderecamento/enderecamento');
const Empresa = require('../../models/parametro/empresa');
const EnderecamentoArea = require('../../models/enderecamento/enderecamento_area');
const EnderecamentoSetor = require('../../models/enderecamento/enderecamento_setor');
const Setor = require('../../models/compra/setor');

module.exports.list = async params => {
    try {
        const { Op } = require('sequelize');
        let where = {};

        let whereArea = {};
        const setorEstoqueId = params.setor_estoque_id || params.id_setor_estoque || params.setor_id;
        if (setorEstoqueId) {
            whereArea.setor_id = setorEstoqueId;
        }

        let options = {
            include: [
                { model: Empresa, as: 'empresa', attributes: ['codigo', 'razao_social', 'nome_fantasia'] },
                { 
                    model: EnderecamentoArea, 
                    as: 'area',
                    where: Object.keys(whereArea).length > 0 ? whereArea : undefined,
                    required: Object.keys(whereArea).length > 0,
                    include: [
                        { model: Setor, as: 'setor', attributes: ['codigo', 'nome'] }
                    ]
                },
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

        // Coleta setores de estoque únicos para preenchimento caso o include aninhado venha vazio
        const setorIdsFaltantes = new Set();
        result.forEach(item => {
            const area = item.area;
            if (area && area.setor_id && (!area.setor || !area.setor.nome)) {
                setorIdsFaltantes.add(area.setor_id);
            }
        });

        let mapSetores = {};
        if (setorIdsFaltantes.size > 0) {
            try {
                const setoresEncontrados = await Setor.findAll({
                    where: { codigo: Array.from(setorIdsFaltantes) },
                    attributes: ['codigo', 'nome', 'filial']
                });
                setoresEncontrados.forEach(s => {
                    const key = `${s.filial}_${s.codigo}`;
                    mapSetores[key] = { codigo: s.codigo, nome: s.nome };
                    mapSetores[s.codigo] = { codigo: s.codigo, nome: s.nome };
                });
            } catch (err) {
                console.error('Erro ao buscar setores de estoque faltantes:', err);
            }
        }

        const data = result.map(item => {
            const plainItem = item.get({ plain: true });
            plainItem.id_filial = plainItem.empresa;
            plainItem.id_area = plainItem.area;
            plainItem.id_setor = plainItem.setor;
            delete plainItem.empresa;
            delete plainItem.area;
            delete plainItem.setor;

            if (plainItem.id_area && plainItem.id_area.setor_id && (!plainItem.id_area.setor || !plainItem.id_area.setor.nome)) {
                const filialCod = plainItem.id_filial ? (plainItem.id_filial.codigo || plainItem.id_filial) : undefined;
                const key = `${filialCod}_${plainItem.id_area.setor_id}`;
                plainItem.id_area.setor = mapSetores[key] || mapSetores[plainItem.id_area.setor_id] || plainItem.id_area.setor;
            }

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
                { 
                    model: EnderecamentoArea, 
                    as: 'area',
                    include: [
                        { model: Setor, as: 'setor', attributes: ['codigo', 'nome'] }
                    ]
                },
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
