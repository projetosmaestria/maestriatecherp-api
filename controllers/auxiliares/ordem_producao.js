const Op = require('sequelize').Op;
const Produto = require('../../models/compra/produto.js');
const helper = require('../../utils/helper.util');
const AjusteEmpenhoController = require('../ppcp/ajuste_empenho');
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');

function parseTimeToMinutes(timeStr) {
    if (!timeStr) return 0;
    const parts = String(timeStr).split(':');
    if (parts.length === 3) {
        return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10) + parseInt(parts[2], 10) / 60;
    } else if (parts.length === 2) {
        return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    }
    return parseFloat(timeStr) || 0;
}

function formatMySqlDate(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// Lista todas as células de trabalho disponíveis na tabela celulas_trab
module.exports.listarCelulas = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [celulas] = await dbProducao.query(
            `SELECT CODIGO, NOME FROM celulas_trab ORDER BY NOME ASC;`
        );
        res.json({ success: true, data: celulas || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar células de trabalho.', error: err.message });
    }
};

// Lista todas as maquinas disponíveis
module.exports.listarMaquinas = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [maquinas] = await dbProducao.query(
            `SELECT CODIGO, DESCRICAO, CELULA_TRAB FROM maquinas ORDER BY DESCRICAO ASC;`
        );
        res.json({ success: true, data: maquinas || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar maquinas.', error: err.message });
    }
};

// Lista todos os recursos disponíveis
module.exports.listarRecursos = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [recursos] = await dbProducao.query(
            `SELECT CODIGO, NOME, COD_TIPO FROM recursos ORDER BY NOME ASC;`
        );
        res.json({ success: true, data: recursos || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar recursos.', error: err.message });
    }
};

// Atualiza o cod_celula_ter de um itemoperacao específico
module.exports.atualizarCelulaItemOperacao = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const { itemoperacaoId, cod_celula_ter } = req.body;

        if (!itemoperacaoId) {
            return res.status(400).json({ success: false, message: 'itemoperacaoId não informado.' });
        }

        await dbProducao.query(
            `UPDATE itemoperacao SET COD_CELULA_TER = ? WHERE CODIGO = ?;`,
            { replacements: [cod_celula_ter, itemoperacaoId] }
        );

        res.json({ success: true, message: 'Célula de trabalho atualizada com sucesso.' });
    } catch (err) {
        console.error('[CELULAS API] Erro ao atualizar célula do itemoperacao:', err);
        res.status(500).json({ success: false, message: 'Erro ao atualizar célula de trabalho.', error: err.message });
    }
};

module.exports.gerarOrdemProducao = async function(req, res) {
    const { pedidoId, produtos } = req.body;

    if (!produtos || !Array.isArray(produtos) || produtos.length === 0) {
        console.error("[IMPORTADOR API] Erro: Lista de produtos para produção vazia.");
        return res.status(400).json({ success: false, message: "Lista de produtos para produção vazia." });
    }

    const dec_pedido_id = pedidoId ? helper.verificarDecodificarPk(pedidoId) : null;

    try {
        const dbProducao = require('../../databases/sq_producao');
        const dbPrincipal = require('../../databases/sq_principal');

        // Responsável: o usuário do login. Empresa: a do pedido de origem (sem pedido, a empresa do login),
        // que precisa estar liberada para o usuário. Setor do produto acabado: parâmetro do sistema, como no desktop.
        const finalUsuarioId = Number(req.userId) || 0;
        let finalFilialId = null;
        if (dec_pedido_id) {
            const [pedido] = await dbPrincipal.query('SELECT FILIAL FROM cad_orca WHERE CODIGO = ? LIMIT 1;', { replacements: [dec_pedido_id] });
            if (!pedido || !pedido.length) return res.status(404).json({ success: false, message: 'Pedido não encontrado.' });
            finalFilialId = Number(pedido[0].FILIAL);
        } else {
            const empresa = await parametrosCliente.empresaDoLogin();
            finalFilialId = empresa ? Number(empresa.filial) : null;
        }
        if (!finalFilialId || !(await filiais.liberada(req, finalFilialId))) {
            return res.status(403).json({ success: false, message: 'A empresa do pedido não está liberada para você (Parâmetros &gt; Colaboradores &gt; Liberação de filial).' });
        }
        const [parametros] = await dbPrincipal.query('SELECT SETOR_PRODUTO_ACABADO_PCP_ID FROM parametros LIMIT 1;');
        const setorAcabado = parametros && parametros[0] && Number(parametros[0].SETOR_PRODUTO_ACABADO_PCP_ID) > 0 ? Number(parametros[0].SETOR_PRODUTO_ACABADO_PCP_ID) : null;
        
        const opsGeradas = [];

        // Insere as OPs no banco de produção diretamente para os produtos selecionados
        for (const item of produtos) {
            const decProdId = helper.verificarDecodificarPk(item.produtoId);
            const qtd = parseFloat(item.quantidade) || 1;

            const produtoInfo = await Produto.findOne({
                where: { codigo: decProdId },
                raw: true
            });

            if (!produtoInfo) {
                continue;
            }

            const descProd = produtoInfo.descricao;

            // Busca o roteiro na tabela operacoes antes de criar a OP para obter o operacaoId
            const [operacoes] = await dbProducao.query(
                `SELECT CODIGO FROM operacoes WHERE cod_produto = ? AND roteiro = 1 AND setor = 1 LIMIT 1;`,
                { replacements: [decProdId] }
            );

            let operacaoId = null;
            if (operacoes && operacoes.length > 0) {
                operacaoId = operacoes[0].CODIGO;
            }

            // Insere na tabela producoes
            const pad = (n) => String(n).padStart(2, '0');
            const dataAtual = new Date();
            const dataFormatada = `${dataAtual.getFullYear()}-${pad(dataAtual.getMonth() + 1)}-${pad(dataAtual.getDate())} ${pad(dataAtual.getHours())}:${pad(dataAtual.getMinutes())}:${pad(dataAtual.getSeconds())}`;
            const previsaoPadrao = '1899-12-30 00:00:00';
            const terminoPadrao = '0000-00-00 00:00:00';

            // Converte datetime-local ("YYYY-MM-DDTHH:MM" ou "YYYY-MM-DD HH:MM") para formato MySQL
            function parseDateTimeToMySQL(raw) {
                if (!raw) return null;
                const normalized = raw.replace('T', ' ');
                // Garante que o valor tenha segundos
                return normalized.length === 16 ? normalized + ':00' : normalized.slice(0, 19);
            }

            let dataInicio = parseDateTimeToMySQL(item.data_inicio) || dataFormatada;
            let dataFim    = parseDateTimeToMySQL(item.data_fim)    || previsaoPadrao;

            if (Array.isArray(item.operacoes) && item.operacoes.length > 0) {
                const opsFrontOrdenadas = [...item.operacoes].sort((a, b) => parseInt(a.seq) - parseInt(b.seq));
                if (opsFrontOrdenadas[0] && opsFrontOrdenadas[0].data_inicio) {
                    dataInicio = parseDateTimeToMySQL(opsFrontOrdenadas[0].data_inicio);
                }
                if (opsFrontOrdenadas[opsFrontOrdenadas.length - 1] && opsFrontOrdenadas[opsFrontOrdenadas.length - 1].data_fim) {
                    dataFim = parseDateTimeToMySQL(opsFrontOrdenadas[opsFrontOrdenadas.length - 1].data_fim);
                }
            }

            const [resultInsert] = await dbProducao.query(
                `INSERT INTO producoes (PRODUTO, QUANTIDADE, LOTE, INICIO, PREVISAO, URGENTE, OBSERVACOES, SITUACAO, TERMINO, COD_PRODUCAO, FILIAL, SETOR_PRODUTO_ACABADO_ID, PRODUCAO_USUARIO_ID) 
                 VALUES (?, ?, '', ?, ?, 'N', '', 'A', ?, '', ?, ?, ?);`,
                {
                    replacements: [
                        decProdId,
                        qtd,
                        dataInicio,
                        dataFim,
                        terminoPadrao,
                        finalFilialId,
                        setorAcabado,
                        finalUsuarioId
                    ]
                }
            );

            const producaoId = resultInsert;
            const codProducao = String(producaoId).padStart(7, '0');

            // Atualiza COD_PRODUCAO
            await dbProducao.query(
                `UPDATE producoes SET COD_PRODUCAO = ? WHERE CODIGO = ?;`,
                { replacements: [codProducao, producaoId] }
            );

            // Se houver pedido, insere na tabela ped_prod vinculando ao item do pedido se disponível
            if (dec_pedido_id) {
                const decItemId = item.itemId ? helper.verificarDecodificarPk(item.itemId) : null;
                await dbProducao.query(
                    `INSERT INTO ped_prod (PRODUCAO, PEDIDO, ITEM, QUANTIDADE) VALUES (?, ?, ?, ?);`,
                    { replacements: [producaoId, dec_pedido_id, decItemId, qtd] }
                );
            }

            // Insere os dados na tabela ajuste_empenho para cada subproduto cadastrado na engenharia
            try {
                const componentes = await ProdEngenharia.findAll({
                    where: { produto: decProdId },
                    raw: true
                });

                if (componentes && componentes.length > 0) {
                    const sequenciaVal = item.sequencia || null;
                    for (const comp of componentes) {
                        const subprodId = comp.subproduto;
                        
                        let qtdNecessaria = parseFloat(comp.quantidade || 0) * qtd;
                        if (item.componentesCustom && Array.isArray(item.componentesCustom)) {
                            const customComp = item.componentesCustom.find(c => String(c.subprodutoId) === String(helper.verificarCodificarPk(subprodId)));
                            if (customComp && typeof customComp.quantidade !== 'undefined') {
                                qtdNecessaria = parseFloat(customComp.quantidade);
                            }
                        }

                        // Busca informações adicionais do subproduto para capturar o custo médio
                        const subprodInfo = await Produto.findOne({
                            where: { codigo: subprodId },
                            raw: true
                        });

                        const custoMedio = subprodInfo && subprodInfo.custo_medio !== undefined ? subprodInfo.custo_medio : 0;

                        await AjusteEmpenhoController.criarAjusteEmpenho({
                            producao: producaoId,
                            produto: subprodId,
                            setor: 1,
                            item: sequenciaVal,
                            custo: custoMedio,
                            quantidade: qtdNecessaria
                        });
                    }
                }
            } catch (errEmpenho) {
                console.error("[AJUSTE EMPENHO] Falha ao criar ajuste_empenho na geração de OP:", errEmpenho);
            }

            // Se o roteiro operacional foi encontrado, insere as etapas correspondentes na tabela operacao_producao
            if (operacaoId) {
                // Busca as etapas na tabela itemoperacao
                const [itens] = await dbProducao.query(
                    `SELECT CODIGO, descricao, tempo_prev, cod_recurso, cod_celula_ter, FERRAMENTA FROM itemoperacao WHERE operacao = ?;`,
                    { replacements: [operacaoId] }
                );

                if (itens && itens.length > 0) {
                    // Monta mapa de configurações editadas pelo usuário (tempos e vínculos)
                    const configsEditadas = {};
                    if (Array.isArray(item.operacoes) && item.operacoes.length > 0) {
                        item.operacoes.forEach((opFront, idx) => {
                            if (itens[idx]) {
                                configsEditadas[itens[idx].CODIGO] = {
                                    time: opFront.time,
                                    celula: opFront.celula,
                                    maquina: opFront.maquina,
                                    recurso: opFront.recurso,
                                    data_inicio: opFront.data_inicio,
                                    data_fim: opFront.data_fim
                                };
                            }
                        });
                    }

                    let correnteInicio = new Date(dataInicio.replace(' ', 'T'));
                    if (isNaN(correnteInicio.getTime())) {
                        correnteInicio = new Date();
                    }
                    let itemSequencial = 1;

                    for (const operacaoItem of itens) {
                        const codigoOp = operacaoItem.CODIGO;
                        // Monta o código de barras padrão EAN-13
                        const codBarras = String(producaoId) + String(codigoOp).padStart(13 - String(producaoId).length, '0');

                        const config = configsEditadas[codigoOp] || {};
                        const tempoPrev = config.time || operacaoItem.tempo_prev;
                        const codRecurso = config.recurso || operacaoItem.cod_recurso || 1;
                        const codCelula = config.celula || operacaoItem.cod_celula_ter || 1;
                        const codMaquina = config.maquina || null;

                        // Atualiza os vínculos globais se foram enviados
                        if (codMaquina && codCelula) {
                            await dbProducao.query(`UPDATE maquinas SET CELULA_TRAB = ? WHERE CODIGO = ?;`, { replacements: [codCelula, codMaquina] });
                        }
                        if (codRecurso && codMaquina) {
                            await dbProducao.query(`UPDATE recursos SET COD_TIPO = ? WHERE CODIGO = ?;`, { replacements: [codMaquina, codRecurso] });
                        }

                        let dataInicioOp;
                        let dataPrevisaoOp;

                        if (config.data_inicio && config.data_fim) {
                            dataInicioOp = new Date(config.data_inicio.replace('T', ' '));
                            dataPrevisaoOp = new Date(config.data_fim.replace('T', ' '));
                            if (!isNaN(dataPrevisaoOp.getTime())) {
                                correnteInicio = new Date(dataPrevisaoOp);
                            }
                        } else if (config.data_inicio) {
                            dataInicioOp = new Date(config.data_inicio.replace('T', ' '));
                            const duracaoLoteMinutos = parseTimeToMinutes(tempoPrev) * qtd;
                            correnteInicio = new Date(dataInicioOp);
                            correnteInicio.setMinutes(correnteInicio.getMinutes() + duracaoLoteMinutos);
                            dataPrevisaoOp = new Date(correnteInicio);
                        } else {
                            const duracaoLoteMinutos = parseTimeToMinutes(tempoPrev) * qtd;
                            dataInicioOp = new Date(correnteInicio);
                            correnteInicio.setMinutes(correnteInicio.getMinutes() + duracaoLoteMinutos);
                            dataPrevisaoOp = new Date(correnteInicio);
                        }

                        const [resultInsertOp] = await dbProducao.query(
                            `INSERT INTO operacao_producao (PRODUCAO, COD_BARRAS, SEQUENCIA, CODIGO_OP, OPERACAO, TEMPO_PREV, COD_RECURSO, COD_CELULA_TER, SETUP, LOTE_PADRAO, FERRAMENTA, DESCRICAO, TIPO_LINHA, LINHA_PRODUCAO, TEMPO_PADRAO, SOBREPOSICAO, TEMPO_SOBRE, SITUACAO, DATA_INICIO, DATA_FIM) 
                             VALUES (?, ?, 0, ?, ?, ?, ?, ?, '', 0.00000, ?, ?, '', '', '00:00:00', '', '', 'NÃO INICIADA', ?, ?);`,
                            {
                                replacements: [
                                    producaoId,
                                    codBarras,
                                    codigoOp,
                                    operacaoId,
                                    tempoPrev || '00:01:00',
                                    codRecurso,
                                    codCelula,
                                    operacaoItem.FERRAMENTA !== undefined && operacaoItem.FERRAMENTA !== null ? operacaoItem.FERRAMENTA : 0,
                                    operacaoItem.descricao || '',
                                    formatMySqlDate(dataInicioOp),
                                    formatMySqlDate(dataPrevisaoOp)
                                ]
                            }
                        );

                        const operacaoProducaoId = resultInsertOp;

                        const pad = (n) => String(n).padStart(2, '0');
                        const dataInicioFormatada = `${dataInicioOp.getFullYear()}-${pad(dataInicioOp.getMonth() + 1)}-${pad(dataInicioOp.getDate())}`;
                        const horaInicioFormatada = `${pad(dataInicioOp.getHours())}:${pad(dataInicioOp.getMinutes())}:${pad(dataInicioOp.getSeconds())}`;

                        const dataFimFormatada = `${dataPrevisaoOp.getFullYear()}-${pad(dataPrevisaoOp.getMonth() + 1)}-${pad(dataPrevisaoOp.getDate())}`;
                        const horaFimFormatada = `${pad(dataPrevisaoOp.getHours())}:${pad(dataPrevisaoOp.getMinutes())}:${pad(dataPrevisaoOp.getSeconds())}`;

                        // Insere os detalhes do cronograma e tempo do processo na tabela apontamento_detalhe
                        await dbProducao.query(
                            `INSERT INTO apontamento_detalhe (LIG_ID_OPERACAO, DATA_INICIO, HORA_INICIO, DATA_FIM, HORA_FIM, PRODUCAO, OPERACAO, PRODUZIDO, PERDIDO, DATA_CADASTRO) 
                             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?);`,
                            {
                                replacements: [
                                    operacaoProducaoId,
                                    dataInicioFormatada,
                                    horaInicioFormatada,
                                    dataFimFormatada,
                                    horaFimFormatada,
                                    producaoId,
                                    operacaoId,
                                    dataFormatada
                                ]
                            }
                        );

                        // Insere na tabela apontamento
                        await dbProducao.query(
                            `INSERT INTO apontamento (PRODUCAO, ITEM, COD_BARRAS, OPERACAO, DATA_INICIO, DATA_TERMINO, HORA_INICIO, HORA_TERMINO, TEMPO_PREV, SITUACAO, OPERACAO_PRODUCAO_ID) 
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NAO INICIADA', ?);`,
                            {
                                replacements: [
                                    producaoId,
                                    itemSequencial,
                                    codBarras,
                                    codigoOp,
                                    dataInicioFormatada,
                                    dataFimFormatada,
                                    horaInicioFormatada,
                                    horaFimFormatada,
                                    tempoPrev || '00:01:00',
                                    operacaoProducaoId
                                ]
                            }
                        );

                        itemSequencial++;
                    }

                    // Atualiza a previsão geral da produção com o término do último processo da lista
                    const previsaoFinalOP = formatMySqlDate(correnteInicio);
                    await dbProducao.query(
                        `UPDATE producoes SET PREVISAO = ? WHERE CODIGO = ?;`,
                        { replacements: [previsaoFinalOP, producaoId] }
                    );
                }
            }

            opsGeradas.push({
                producaoId,
                codProducao,
                produtoId: helper.verificarCodificarPk(decProdId),
                descricao: descProd,
                quantidade: qtd
            });
        }

        res.json({
            success: true,
            message: "Ordens de produção geradas com sucesso.",
            data: opsGeradas
        });
    } catch (error) {
        console.error("[IMPORTADOR API] Erro ao gerar ordens de produção:", error);
        res.status(500).json({
            success: false,
            message: "Erro interno ao gerar ordens de produção.",
            error: error.message
        });
    }
};
