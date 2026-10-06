const EmpresaParametros = require('../../models/parametro/empresa_parametros');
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

        // Caso ainda não tenha registro no banco para esta empresa, retorna valores padrão
        if (!params) {
            return {
                id: 0,
                empresa_id: idEmpresa,
                separacao_cegas: 'N',
                permitir_encerrar_pendente: 'N',
                habilitar_separacao_caixa: 'S',
                nomenclatura_caixa: 'Caixa'
            };
        }

        return params.dataValues;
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

        const dadosSalvar = {
            empresa_id: idEmpresa,
            separacao_cegas: dados.separacao_cegas === 'S' || dados.separacao_cegas === true || dados.separacao_cegas === 1 || dados.separacao_cegas === '1' ? 'S' : 'N',
            permitir_encerrar_pendente: dados.permitir_encerrar_pendente === 'S' || dados.permitir_encerrar_pendente === true || dados.permitir_encerrar_pendente === 1 || dados.permitir_encerrar_pendente === '1' ? 'S' : 'N',
            habilitar_separacao_caixa: dados.habilitar_separacao_caixa === 'N' || dados.habilitar_separacao_caixa === false || dados.habilitar_separacao_caixa === 0 || dados.habilitar_separacao_caixa === '0' ? 'N' : 'S',
            nomenclatura_caixa: dados.nomenclatura_caixa && String(dados.nomenclatura_caixa).trim() !== '' ? String(dados.nomenclatura_caixa).trim() : 'Caixa',
            data_alteracao: new Date()
        };

        if (params) {
            await params.update(dadosSalvar);
            return {
                success: true,
                message: "Parâmetros da empresa atualizados com sucesso.",
                data: params.dataValues
            };
        } else {
            dadosSalvar.data_cadastro = new Date();
            const criado = await EmpresaParametros.create(dadosSalvar);
            return {
                success: true,
                message: "Parâmetros da empresa salvos com sucesso.",
                data: criado.dataValues
            };
        }
    } catch (erro) {
        console.error("Erro ao salvar parâmetros da empresa:", erro);
        throw erro;
    }
};
