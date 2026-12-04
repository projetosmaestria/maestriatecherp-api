const EmpresaParametros = require('../../models/parametro/empresa_parametros');
const statusEmpresa = require('./status_empresa');
const Status = require('../../models/vendas/status');
const helper = require('../../utils/helper.util');
const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const WhatsappAprovacao = require('../financeiro/whatsapp_aprovacao');
const xkeychat = require('../integracao/xkeychat');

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

/*
 * Parâmetros da conferência no SAX Separação (scripts_banco/script_conferencia_api.sql), fora do model como a foto:
 *   conferencia_aceita_digitacao  S = aceita o código digitado; N = só o leitor (quem tem a 580.05 digita)
 *   conferencia_cega              S = conferência às cegas (o SAX Separação não mostra as quantidades lidas)
 * Base sem o script: leitura devolve o padrão e gravar o valor diferente do padrão responde 422.
 */
const CONFERENCIA = { conferencia_aceita_digitacao: 'S', conferencia_cega: 'N' };
async function colunasConferencia() {
    const linhas = await EmpresaParametros.sequelize.query(
        `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME IN (:colunas)`,
        { type: QueryTypes.SELECT, replacements: { banco: bancoPrincipal(), colunas: Object.keys(CONFERENCIA) } });
    return new Set(linhas.map((l) => l.c));
}
async function lerConferencia(idEmpresa) {
    const existentes = await colunasConferencia();
    const valores = { ...CONFERENCIA };
    if (!existentes.size) return valores;
    const [linha] = await EmpresaParametros.sequelize.query(
        `SELECT ${[...existentes].join(', ')} FROM ${tabelaParametros()} WHERE empresa_id = :id`, { type: QueryTypes.SELECT, replacements: { id: idEmpresa } });
    if (linha) for (const c of existentes) valores[c] = linha[c] === 'S' ? 'S' : 'N';
    return valores;
}
const simNao = (v) => (v === 'S' || v === true || v === 1 || v === '1' || v === 'true' ? 'S' : 'N');
async function gravarConferencia(idEmpresa, dados) {
    const enviados = Object.keys(CONFERENCIA).filter((c) => dados[c] !== undefined);
    if (!enviados.length) return;
    const existentes = await colunasConferencia();
    const sets = [];
    const repl = { id: idEmpresa };
    for (const c of enviados) {
        const valor = simNao(dados[c]);
        if (!existentes.has(c)) {
            if (valor === CONFERENCIA[c]) continue;
            const erro = new Error('Esta base ainda não tem os parâmetros da conferência do MaestriaTech Separação. Peça ao suporte para aplicar o script do banco (script_conferencia_api.sql).');
            erro.status = 422;
            throw erro;
        }
        sets.push(`${c} = :${c}`); repl[c] = valor;
    }
    if (sets.length) await EmpresaParametros.sequelize.query(`UPDATE ${tabelaParametros()} SET ${sets.join(', ')} WHERE empresa_id = :id`, { replacements: repl });
}

/*
 * Listas de status da empresa (services/parametro/status_empresa.js): separação no aplicativo de celular e
 * conferência no SAX Separação. No GET vêm com código, descrição e cor; no POST, a lista enviada troca a gravada
 * (campo não enviado mantém a lista atual).
 */
const LISTAS_STATUS = {
    status_separacao: { tabela: statusEmpresa.TABELAS.separacao, rotulo: 'Status disponíveis para separação (aplicativo de celular)' },
    status_conferencia: { tabela: statusEmpresa.TABELAS.conferencia, rotulo: 'Status disponíveis para conferência (MaestriaTech Separação)' },
};

async function lerListasStatus(idEmpresa) {
    const codigos = {};
    for (const [campo, { tabela }] of Object.entries(LISTAS_STATUS)) {
        codigos[campo] = (await statusEmpresa.ler(tabela, [idEmpresa])).get(idEmpresa) || [];
    }
    const todos = [...new Set(Object.values(codigos).flat())];
    const detalhes = new Map();
    if (todos.length) {
        for (const st of await Status.findAll({ where: { codigo: todos } })) {
            detalhes.set(Number(st.codigo), { id: st.codigo, codigo: st.codigo, descricao: st.descricao, cor: st.cor });
        }
    }
    // Só os status que ainda existem (os demais a tela não mostra e somem na próxima gravação)
    return Object.fromEntries(Object.entries(codigos).map(([campo, lista]) => [campo, lista.filter((c) => detalhes.has(c)).map((c) => detalhes.get(c))]));
}

/** Códigos enviados pela tela (números ou objetos { codigo | id | status_id }). */
function codigosEnviados(lista) {
    return [...new Set(lista
        .map((item) => (typeof item === 'object' && item !== null ? parseInt(item.codigo || item.id || item.status_id, 10) : parseInt(item, 10)))
        .filter((id) => !isNaN(id) && id >= 0))];
}

/** Listas enviadas, conferidas antes de gravar qualquer campo (422 com todos os problemas). */
async function conferirListasStatus(dados) {
    const listas = {};
    const problemas = [];
    for (const [campo, { tabela, rotulo }] of Object.entries(LISTAS_STATUS)) {
        if (!Array.isArray(dados[campo])) continue;
        const codigos = codigosEnviados(dados[campo]);
        if (!(await statusEmpresa.existe(tabela))) {
            // Sem o script do banco: lista vazia não muda nada; com status, recusa
            if (codigos.length) problemas.push(`${rotulo}: este parâmetro ainda não existe nesta base (peça ao suporte para aplicar o script do banco)`);
            continue;
        }
        const erro = statusEmpresa.mensagemInexistentes(await statusEmpresa.inexistentes(codigos));
        if (erro) problemas.push(`${rotulo}: ${erro}`);
        listas[tabela] = codigos;
    }
    if (problemas.length) {
        const erro = new Error(problemas.join('; '));
        erro.status = 422;
        throw erro;
    }
    return listas;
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
        xkeychat: await xkeychat.situacao(idEmpresa),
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

        // Status disponíveis para separação (celular) e para conferência (SAX Separação) desta empresa
        const listasStatus = await lerListasStatus(idEmpresa);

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
                ...CONFERENCIA,
                ...listasStatus
            };
        }

        const resultado = {
            ...params.dataValues,
            ...whatsapp,
            foto_obrigatoria_faturamento_entrada: await lerFotoObrigatoria(idEmpresa),
            ...(await lerConferencia(idEmpresa)),
            ...listasStatus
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

        // Listas de status conferidas antes de gravar qualquer campo
        const listasStatus = await conferirListasStatus(dados);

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
        await gravarConferencia(idEmpresa, dados);

        // Troca as listas de status enviadas (separação no celular, conferência no SAX Separação)
        for (const [tabela, codigos] of Object.entries(listasStatus)) await statusEmpresa.gravar(tabela, idEmpresa, codigos);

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
