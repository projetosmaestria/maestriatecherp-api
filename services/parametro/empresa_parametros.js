const EmpresaParametros = require('../../models/parametro/empresa_parametros');
const EmpresaParamStatusSeparacao = require('../../models/parametro/empresa_param_status_separacao');
const Status = require('../../models/vendas/status');
const helper = require('../../utils/helper.util');
const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const WhatsappAprovacao = require('../financeiro/whatsapp_aprovacao');
const helena = require('../integracao/helena');

const TAMANHO_MAX_MENSAGEM = 2000;

/*
 * Foto obrigatória no faturamento de entrada do aplicativo (scripts_banco/script_foto_obrigatoria_faturamento.sql).
 * Fica fora do model: em base sem o script, a leitura devolve 'N' e os demais parâmetros continuam funcionando.
 */
const COLUNA_FOTO = 'foto_obrigatoria_faturamento_entrada';
const bancoPrincipal = () => `${bancoEmpresa.prefixo()}_principal`;
const tabelaParametros = () => `${bancoPrincipal()}.empresa_parametros`;
async function temColunaFoto() {
    const [linha] = await EmpresaParametros.sequelize.query(
        `SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = :coluna`,
        { type: QueryTypes.SELECT, replacements: { banco: bancoPrincipal(), coluna: COLUNA_FOTO } });
    return Number(linha && linha.n) > 0;
}
async function lerFotoObrigatoria(idEmpresa) {
    if (!(await temColunaFoto())) return 'N';
    const [linha] = await EmpresaParametros.sequelize.query(
        `SELECT ${COLUNA_FOTO} AS valor FROM ${tabelaParametros()} WHERE empresa_id = :id`, { type: QueryTypes.SELECT, replacements: { id: idEmpresa } });
    return linha && linha.valor === 'S' ? 'S' : 'N';
}
async function gravarFotoObrigatoria(idEmpresa, valor) {
    if (!(await temColunaFoto())) {
        if (valor !== 'S') return;
        const erro = new Error('Esta base ainda não tem o parâmetro "Foto obrigatória no faturamento de entrada". Peça ao suporte para aplicar o script do banco (script_foto_obrigatoria_faturamento.sql).');
        erro.status = 422;
        throw erro;
    }
    await EmpresaParametros.sequelize.query(
        `UPDATE ${tabelaParametros()} SET ${COLUNA_FOTO} = :valor WHERE empresa_id = :id`, { replacements: { id: idEmpresa, valor } });
}

function novaChave() {
    return crypto.randomBytes(24).toString('hex');
}

/** Campos do WhatsApp (faturamento de entrada pelo app) acrescentados à resposta do GET. */
async function dadosWhatsapp(idEmpresa, params, baseUrl) {
    let chave = params ? params.whatsapp_webhook_chave : null;
    // A chave do webhook é criada na primeira consulta e fica gravada
    if (!chave) {
        chave = novaChave();
        if (params) {
            await params.update({ whatsapp_webhook_chave: chave });
        } else {
            await EmpresaParametros.create({ empresa_id: idEmpresa, whatsapp_webhook_chave: chave, data_cadastro: new Date(), data_alteracao: new Date() });
        }
    }
    const mensagem = params && params.mensagem_whatsapp_faturamento && String(params.mensagem_whatsapp_faturamento).trim()
        ? params.mensagem_whatsapp_faturamento : WhatsappAprovacao.MENSAGEM_PADRAO;
    return {
        whatsapp_faturamento_entrada: params && params.whatsapp_faturamento_entrada === 'S' ? 'S' : 'N',
        mensagem_whatsapp_faturamento: mensagem,
        mensagem_whatsapp_padrao: WhatsappAprovacao.MENSAGEM_PADRAO,
        marcadores_mensagem: WhatsappAprovacao.MARCADORES,
        whatsapp_webhook_url: `${String(baseUrl || '').replace(/\/+$/, '')}/whatsapp/xkeychat/webhook/${chave}`,
        helena: await helena.situacao(idEmpresa),
    };
}

module.exports.obterPorEmpresa = async function (empresaId, baseUrl) {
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

        const whatsapp = await dadosWhatsapp(idEmpresa, params, baseUrl);
        // O registro pode ter sido criado agora (chave do webhook)
        if (!params) params = await EmpresaParametros.findOne({ where: { empresa_id: idEmpresa } });

        if (!params) {
            return {
                ...whatsapp,
                id: 0,
                empresa_id: idEmpresa,
                separacao_cegas: 'N',
                permitir_encerrar_pendente: 'N',
                habilitar_separacao_caixa: 'S',
                nomenclatura_caixa: 'Caixa',
                status_iniciar_separacao: null,
                status_finalizar_separacao: null,
                foto_obrigatoria_faturamento_entrada: 'N',
                status_separacao: listaStatusDetalhes
            };
        }

        const resultado = {
            ...params.dataValues,
            ...whatsapp,
            foto_obrigatoria_faturamento_entrada: await lerFotoObrigatoria(idEmpresa),
            status_separacao: listaStatusDetalhes
        };
        delete resultado.whatsapp_webhook_chave;

        return resultado;
    } catch (erro) {
        console.error("Erro ao obter parâmetros da empresa:", erro);
        throw erro;
    }
};

module.exports.salvar = async function (dados, baseUrl) {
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

        // Campos não enviados mantêm o valor atual (a aba do WhatsApp pode gravar só os campos dela)
        if (params) {
            ['separacao_cegas', 'permitir_encerrar_pendente', 'habilitar_separacao_caixa', 'nomenclatura_caixa',
                'status_iniciar_separacao', 'status_finalizar_separacao'].forEach((campo) => {
                if (dados[campo] === undefined) dadosSalvar[campo] = params[campo];
            });
        }

        // WhatsApp no faturamento de entrada do app: campos não enviados mantêm o valor atual
        if (dados.whatsapp_faturamento_entrada !== undefined) {
            const marcado = dados.whatsapp_faturamento_entrada;
            dadosSalvar.whatsapp_faturamento_entrada = (marcado === 'S' || marcado === true || marcado === 1 || marcado === '1' || marcado === 'true') ? 'S' : 'N';
        }
        if (dados.mensagem_whatsapp_faturamento !== undefined) {
            const texto = String(dados.mensagem_whatsapp_faturamento ?? '').replace(/\r\n/g, '\n');
            if (texto.length > TAMANHO_MAX_MENSAGEM) {
                const erro = new Error(`A mensagem do WhatsApp pode ter até ${TAMANHO_MAX_MENSAGEM} caracteres.`);
                erro.status = 422;
                throw erro;
            }
            // Texto igual ao padrão é gravado vazio: segue o padrão se ele mudar
            dadosSalvar.mensagem_whatsapp_faturamento = (!texto.trim() || texto.trim() === WhatsappAprovacao.MENSAGEM_PADRAO.trim()) ? null : texto;
        }

        // Foto obrigatória no faturamento de entrada do app (não enviado mantém o valor atual). Conferido antes de
        // gravar os demais campos: em base sem a coluna, marcar 'S' recusa tudo com 422
        let fotoObrigatoria = null;
        if (dados.foto_obrigatoria_faturamento_entrada !== undefined) {
            const marcado = dados.foto_obrigatoria_faturamento_entrada;
            fotoObrigatoria = (marcado === 'S' || marcado === true || marcado === 1 || marcado === '1' || marcado === 'true') ? 'S' : 'N';
            if (fotoObrigatoria === 'S' && !(await temColunaFoto())) await gravarFotoObrigatoria(idEmpresa, 'S');
        }

        if (params) {
            await params.update(dadosSalvar);
        } else {
            dadosSalvar.data_cadastro = new Date();
            params = await EmpresaParametros.create(dadosSalvar);
        }

        if (fotoObrigatoria !== null) await gravarFotoObrigatoria(idEmpresa, fotoObrigatoria);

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

        const retornoCompleto = await module.exports.obterPorEmpresa(idEmpresa, baseUrl);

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


/** Gera uma nova chave do webhook do XKEYchat (a anterior deixa de funcionar). */
module.exports.novaChaveWebhook = async function (empresaId, baseUrl) {
    const idEmpresa = parseInt(helper.verificarDecodificarPk(empresaId), 10);
    if (isNaN(idEmpresa) || idEmpresa <= 0) {
        throw new Error("Identificador da empresa inválido.");
    }
    const params = await EmpresaParametros.findOne({ where: { empresa_id: idEmpresa } });
    if (params) {
        await params.update({ whatsapp_webhook_chave: novaChave() });
    } else {
        await EmpresaParametros.create({ empresa_id: idEmpresa, whatsapp_webhook_chave: novaChave(), data_cadastro: new Date(), data_alteracao: new Date() });
    }
    return module.exports.obterPorEmpresa(idEmpresa, baseUrl);
};

module.exports.previaMensagem = function (mensagem) {
    return { texto: WhatsappAprovacao.previa(mensagem) };
};
