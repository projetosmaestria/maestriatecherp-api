const ExpedicaoHist = require('../../models/vendas/expedicao_hist');
const Colaborador = require('../../models/vendas/colaborador');

module.exports.list = async params => {
    try {
        // console.log('Parâmetros recebidos no Histórico:', params);
        
        let conditions = {};
        
        if (params.expedicao_id && params.expedicao_id !== 'undefined') {
            conditions.expedicao_id = parseInt(params.expedicao_id);
        }

        if (params.numero_nf && params.numero_nf !== 'undefined') {
            conditions.numero_nf = params.numero_nf.toString();
        }

        // console.log('Condições de busca:', conditions);

        let historico = await ExpedicaoHist.findAll({
            where: conditions,
            order: [['data_cadastro', 'DESC'], ['hora_cadastro', 'DESC']]
        });

        // console.log(`Registros encontrados: ${historico.length}`);

        // Complementa com dados do usuário
        for (let i = 0; i < historico.length; i++) {
            // Converte para objeto plano de forma segura
            let item = historico[i].get({ plain: true });
            
            // console.log(`Processando item index ${i}, usuario_id:`, item.usuario_id);

            if (item.usuario_id && item.usuario_id !== 'undefined') {
                try {
                    let user = await Colaborador.findOne({
                        where: { codigo: item.usuario_id }
                    });
                    item.usuario = user ? user.get({ plain: true }) : null;
                } catch (userError) {
                    console.error('Erro ao buscar colaborador:', userError.message);
                    item.usuario = null;
                }
            } else {
                item.usuario = null;
            }
            
            historico[i] = item;
        }

        return {
            data: historico
        };
    } catch (error) {
        console.error('Erro no service de histórico de expedição:', error);
        throw error;
    }
};

module.exports.create = async data => {
    try {
        // Garantir que os campos obrigatórios estão presentes
        const payload = {
            expedicao_id: data.expedicao_id,
            numero_nf: data.numero_nf,
            usuario_id: data.usuario_id,
            historico: data.historico,
            data_cadastro: data.data_cadastro || new Date().toISOString().split('T')[0],
            hora_cadastro: data.hora_cadastro || new Date().toTimeString().split(' ')[0]
        };

        return await ExpedicaoHist.create(payload);
    } catch (error) {
        console.error('Erro ao criar histórico de expedição:', error);
        throw error;
    }
};
