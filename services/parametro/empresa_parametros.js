const EmpresaParametros = require('../../models/parametro/empresa_parametros');
const EmpresaParamStatusSeparacao = require('../../models/parametro/empresa_param_status_separacao');
const Status = require('../../models/vendas/status');
const helper = require('../../utils/helper.util');

module.exports.obterPorEmpresa = async function (empresaId) {
    try {
        const idEmpresa = parseInt(helper.verificarDecodificarPk(empresaId), 10);
        if (isNaN(idEmpresa) || idEmpresa <= 0) {
            throw new Error("Identificador da empresa inválido.");
        }

        let params = await EmpresaParametros.findOne({
            where: { empresa_id: idEmpresa }
        });

        // Busca os status configurados no grid para separação desta empresa
        const statusConfigurados = await EmpresaParamStatusSeparacao.findAll({
            where: { empresa_id: idEmpresa }
        });

        const listaStatusIds = statusConfigurados.map(s => s.status_id);
        let listaStatusDetalhes = [];
        if (listaStatusIds.length > 0) {
            const todosStatus = await Status.findAll({
                where: { codigo: listaStatusIds }
            });
            listaStatusDetalhes = todosStatus.map(st => ({
                id: st.codigo,
                codigo: st.codigo,
                descricao: st.descricao,
                cor: st.cor
            }));
        }

        if (!params) {
            return {
                id: 0,
                empresa_id: idEmpresa,
                separacao_cegas: 'N',
                permitir_encerrar_pendente: 'N',
                habilitar_separacao_caixa: 'S',
                nomenclatura_caixa: 'Caixa',
                status_iniciar_separacao: null,
                status_finalizar_separacao: null,
                status_separacao: listaStatusDetalhes
            };
        }

        const resultado = {
            ...params.dataValues,
            status_separacao: listaStatusDetalhes
        };

        return resultado;
    } catch (erro) {
        console.error("Erro ao obter parâmetros da empresa:", erro);
        throw erro;
    }
};

module.exports.salvar = async function (dados) {
    try {
        const idEmpresa = parseInt(helper.verificarDecodificarPk(dados.empresa_id), 10);
        if (isNaN(idEmpresa) || idEmpresa <= 0) {
            throw new Error("Identificador da empresa inválido.");
        }

        let params = await EmpresaParametros.findOne({
            where: { empresa_id: idEmpresa }
        });

        let statusIniciar = null;
        if (dados.status_iniciar_separacao !== undefined && dados.status_iniciar_separacao !== null && String(dados.status_iniciar_separacao).trim() !== '') {
            const parsed = parseInt(dados.status_iniciar_separacao, 10);
            if (!isNaN(parsed)) statusIniciar = parsed;
        }

        let statusFinalizar = null;
        if (dados.status_finalizar_separacao !== undefined && dados.status_finalizar_separacao !== null && String(dados.status_finalizar_separacao).trim() !== '') {
            const parsed = parseInt(dados.status_finalizar_separacao, 10);
            if (!isNaN(parsed)) statusFinalizar = parsed;
        }

        const dadosSalvar = {
            empresa_id: idEmpresa,
            separacao_cegas: dados.separacao_cegas === 'S' || dados.separacao_cegas === true || dados.separacao_cegas === 1 || dados.separacao_cegas === '1' ? 'S' : 'N',
            permitir_encerrar_pendente: dados.permitir_encerrar_pendente === 'S' || dados.permitir_encerrar_pendente === true || dados.permitir_encerrar_pendente === 1 || dados.permitir_encerrar_pendente === '1' ? 'S' : 'N',
            habilitar_separacao_caixa: dados.habilitar_separacao_caixa === 'N' || dados.habilitar_separacao_caixa === false || dados.habilitar_separacao_caixa === 0 || dados.habilitar_separacao_caixa === '0' ? 'N' : 'S',
            nomenclatura_caixa: dados.nomenclatura_caixa && String(dados.nomenclatura_caixa).trim() !== '' ? String(dados.nomenclatura_caixa).trim() : 'Caixa',
            status_iniciar_separacao: statusIniciar,
            status_finalizar_separacao: statusFinalizar,
            data_alteracao: new Date()
        };

        if (params) {
            await params.update(dadosSalvar);
        } else {
            dadosSalvar.data_cadastro = new Date();
            params = await EmpresaParametros.create(dadosSalvar);
        }

        // Sincroniza grid de status de separação se enviado
        if (Array.isArray(dados.status_separacao)) {
            const novosStatusIds = [
                ...new Set(
                    dados.status_separacao
                        .map(item => {
                            if (typeof item === 'object' && item !== null) {
                                return parseInt(item.codigo || item.id || item.status_id, 10);
                            }
                            return parseInt(item, 10);
                        })
                        .filter(id => !isNaN(id) && id >= 0)
                )
            ];

            // Remove os que não estão mais na lista
            await EmpresaParamStatusSeparacao.destroy({
                where: { empresa_id: idEmpresa }
            });

            // Insere os novos selecionados
            if (novosStatusIds.length > 0) {
                const registrosParaCriar = novosStatusIds.map(stId => ({
                    empresa_id: idEmpresa,
                    status_id: stId,
                    data_cadastro: new Date()
                }));
                await EmpresaParamStatusSeparacao.bulkCreate(registrosParaCriar);
            }
        }

        const retornoCompleto = await module.exports.obterPorEmpresa(idEmpresa);

        return {
            success: true,
            message: "Parâmetros da empresa salvos com sucesso.",
            data: retornoCompleto
        };
    } catch (erro) {
        console.error("Erro ao salvar parâmetros da empresa:", erro);
        throw erro;
    }
};
