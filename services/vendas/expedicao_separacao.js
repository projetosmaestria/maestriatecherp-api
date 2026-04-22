const ExpedicaoEspSep = require('../../models/auxiliares/expedicao_esp_sep');
const ExpedicaoVolumes = require('../../models/auxiliares/expedicao_volumes');
const Colaborador = require('../../models/vendas/colaborador');
const ExpedicaoHist = require('../../models/vendas/expedicao_hist');
const moment = require('moment');

module.exports.addToWaitList = async (data) => {
    try {
        const waitItem = await ExpedicaoEspSep.create({
            expedicao_id: data.expedicao_id,
            numero_nf: data.numero_nf,
            produto_id: data.produto_id,
            usuario_id: data.usuario_id,
            quantidade_separar: data.quantidade_separar
        });
        return waitItem;
    } catch (error) {
        console.error('Erro ao adicionar à lista de espera de separação:', error);
        throw error;
    }
};

module.exports.getWaitList = async (params) => {
    try {
        const where = {
            expedicao_id: params.expedicao_id
        };
        if (params.produto_id) {
            where.produto_id = params.produto_id;
        }
        if (params.numero_nf) {
            where.numero_nf = params.numero_nf;
        }

        const awaitList = await ExpedicaoEspSep.findAll({
            where: where
        });

        // Como o Colaborador está em outro banco (publico), buscamos separadamente
        for (let i = 0; i < awaitList.length; i++) {
            const item = awaitList[i].dataValues;
            const colaborador = await Colaborador.findOne({
                where: { codigo: item.usuario_id },
                attributes: ['codigo', 'nome']
            });
            awaitList[i].dataValues.usuario = colaborador ? colaborador.dataValues : null;
        }

        return awaitList;
    } catch (error) {
        console.error('Erro ao buscar lista de espera de separação:', error);
        throw error;
    }
};

module.exports.releaseSeparation = async (data) => {
    try {
        const ids = data.ids; 
        const liberadorId = data.usuario_id;
        
        const itemsToRelease = await ExpedicaoEspSep.findAll({
            where: { id: ids }
        });

        for (const item of itemsToRelease) {
            // Verificar se já existe um registro para este volume (0) e produto na expedição
            const volumeExistente = await ExpedicaoVolumes.findOne({
                where: {
                    expedicao_id: item.expedicao_id,
                    produto_id: item.produto_id,
                    volume: 0
                }
            });

            if (volumeExistente) {
                // Se existe, soma as quantidades
                const novaQuantidade = parseFloat(volumeExistente.quantidade_separada) + parseFloat(item.quantidade_separar);
                await volumeExistente.update({
                    quantidade_separada: novaQuantidade
                });
            } else {
                // Se não existe, cria um novo
                await ExpedicaoVolumes.create({
                    expedicao_id: item.expedicao_id,
                    produto_id: item.produto_id,
                    volume: 0,
                    quantidade_separada: item.quantidade_separar
                });
            }

            // Registrar no histórico a liberação
            await ExpedicaoHist.create({
                expedicao_id: item.expedicao_id,
                numero_nf: item.numero_nf,
                usuario_id: liberadorId,
                historico: `Liberou separação de ${item.quantidade_separar} unidades do produto ID ${item.produto_id} (originalmente separado por usuário ID ${item.usuario_id}).`,
                data_cadastro: moment().format('YYYY-MM-DD'),
                hora_cadastro: moment().format('HH:mm:ss')
            });

            // Remove da espera
            await item.destroy();
        }

        return { success: true };
    } catch (error) {
        console.error('Erro ao liberar separação:', error);
        throw error;
    }
};
