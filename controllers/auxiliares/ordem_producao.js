const Op = require('sequelize').Op;
const Produto = require('../../models/compra/produto.js');
const helper = require('../../utils/helper.util');
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');
const roteiroServico = require('../../services/ppcp/roteiro');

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

// Situação (S/N) dos cadastros auxiliares (coluna ATIVO de scripts_banco/script_ppcp_cadastros_ativo_indices.sql).
// As listas trazem todos com ATIVO: a tela mostra os já gravados e oferece só os ativos para novos vínculos.
const ativoDe = async (tabela) => ((await roteiroServico.temColuna(tabela, 'ATIVO')) ? "IF(ATIVO = 'N', 'N', 'S')" : "'S'");

// Lista todas as células de trabalho disponíveis na tabela celulas_trab
module.exports.listarCelulas = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [celulas] = await dbProducao.query(
            `SELECT CODIGO, NOME, ${await ativoDe('celulas_trab')} ATIVO FROM celulas_trab ORDER BY NOME ASC;`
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
            `SELECT CODIGO, DESCRICAO, CELULA_TRAB, ${await ativoDe('maquinas')} ATIVO FROM maquinas ORDER BY DESCRICAO ASC;`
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
            `SELECT CODIGO, NOME, COD_TIPO, ${await ativoDe('recursos')} ATIVO FROM recursos ORDER BY NOME ASC;`
        );
        res.json({ success: true, data: recursos || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar recursos.', error: err.message });
    }
};

// A troca de célula de uma etapa do roteiro (/prod_engenharia/celula_item) fica em controllers/ppcp/roteiro.js (trocarCelulaEtapa)

// Problema de cadastro que impede gerar a OP (responde 422 com a mensagem; a transação é desfeita)
class ErroGeracao extends Error {}

module.exports.gerarOrdemProducao = async function(req, res) {
    const { pedidoId, produtos } = req.body;

    if (!produtos || !Array.isArray(produtos) || produtos.length === 0) {
        console.error("[IMPORTADOR API] Erro: Lista de produtos para produção vazia.");
        return res.status(400).json({ success: false, message: "Lista de produtos para produção vazia." });
    }

    const dec_pedido_id = pedidoId ? helper.verificarDecodificarPk(pedidoId) : null;

    let transacao = null;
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
            return res.status(403).json({ success: false, message: 'A empresa do pedido não está liberada para você (Cadastros &gt; Colaboradores &gt; Liberação de filial).' });
        }
        const [parametros] = await dbPrincipal.query('SELECT SETOR_PRODUTO_ACABADO_PCP_ID FROM parametros LIMIT 1;');
        const setorAcabado = parametros && parametros[0] && Number(parametros[0].SETOR_PRODUTO_ACABADO_PCP_ID) > 0 ? Number(parametros[0].SETOR_PRODUTO_ACABADO_PCP_ID) : null;
        
        const opsGeradas = [];

        // Tudo numa transação: se uma OP, o empenho ou as operações falharem, nada fica gravado e a tela recebe o motivo
        transacao = await dbProducao.transaction();
        const consultaTx = (sql, opcoes = {}) => dbProducao.query(sql, { ...opcoes, transaction: transacao });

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

            // Roteiro (services/ppcp/roteiro.js): o escolhido na tela (item.roteiro_id, do produto ou do grupo do produto;
            // senão 422), ou o número do roteiro do produto (item.roteiro, legado); sem escolha, o padrão do produto, o de
            // menor número do produto, o padrão do grupo do produto e o de menor número do grupo. O SETOR não entra na escolha.
            let roteiroProduto = null;
            try {
                roteiroProduto = await roteiroServico.roteiroDoProduto(decProdId, {
                    roteiroId: item.roteiro_id ? Number(helper.verificarDecodificarPk(item.roteiro_id)) || 0 : 0,
                    numero: item.roteiro,
                });
            } catch (erroRoteiro) {
                if (erroRoteiro instanceof roteiroServico.ErroRoteiro) throw new ErroGeracao(`${descProd}: ${erroRoteiro.message}`);
                throw erroRoteiro;
            }
            const operacaoId = roteiroProduto ? Number(roteiroProduto.codigo) : null;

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

            const [resultInsert] = await consultaTx(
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
            await consultaTx(
                `UPDATE producoes SET COD_PRODUCAO = ? WHERE CODIGO = ?;`,
                { replacements: [codProducao, producaoId] }
            );

            // Se houver pedido, insere na tabela ped_prod vinculando ao item do pedido se disponível
            if (dec_pedido_id) {
                const decItemId = item.itemId ? helper.verificarDecodificarPk(item.itemId) : null;
                await consultaTx(
                    `INSERT INTO ped_prod (PRODUCAO, PEDIDO, ITEM, QUANTIDADE) VALUES (?, ?, ?, ?);`,
                    { replacements: [producaoId, dec_pedido_id, decItemId, qtd] }
                );
            }

            // Empenho dos componentes da estrutura (com_prod, na ordem SEQ), como o desktop (CadProducao.pas):
            // ITEM numerado 1, 2, 3... por componente e SETOR = setor do roteiro da OP (operacoes.SETOR, de onde sai o
            // estoque das operações); o desktop exige o setor de cada componente. item.setor permite informar outro.
            const componentes = await ProdEngenharia.findAll({ where: { produto: decProdId }, order: [['seq', 'ASC']], raw: true });
            if (componentes && componentes.length > 0) {
                let setorComponentes = Number(item.setor) || (roteiroProduto ? Number(roteiroProduto.setor) || 0 : 0);
                if (Number(item.setor)) {
                    const [setorOk] = await dbPrincipal.query('SELECT CODIGO FROM setores WHERE CODIGO = ? LIMIT 1;', { replacements: [Number(item.setor)] });
                    if (!setorOk || !setorOk.length) throw new ErroGeracao(`Setor ${item.setor} não encontrado para os componentes de ${descProd}.`);
                }
                if (!setorComponentes) {
                    throw new ErroGeracao(`${descProd}: não há setor para retirar os componentes. Cadastre o roteiro de produção do produto ou do grupo do produto (PPCP > Cadastros > Roteiros de produção), que define o setor de estoque, ou informe o setor.`);
                }
                let numeroItem = 0;
                for (const comp of componentes) {
                    const subprodId = comp.subproduto;
                    let qtdNecessaria = parseFloat(comp.quantidade || 0) * qtd;
                    if (item.componentesCustom && Array.isArray(item.componentesCustom)) {
                        const customComp = item.componentesCustom.find(c => String(c.subprodutoId) === String(helper.verificarCodificarPk(subprodId)));
                        if (customComp && typeof customComp.quantidade !== 'undefined') {
                            qtdNecessaria = parseFloat(customComp.quantidade);
                        }
                    }
                    const subprodInfo = await Produto.findOne({ where: { codigo: subprodId }, raw: true });
                    const custoMedio = subprodInfo && subprodInfo.custo_medio !== undefined ? Number(subprodInfo.custo_medio) || 0 : 0;
                    numeroItem++;
                    await consultaTx(
                        `INSERT INTO ajuste_empenho (PRODUCAO, PRODUTO, ITEM, QUANTIDADE, CUSTO, SETOR) VALUES (?, ?, ?, ?, ?, ?);`,
                        { replacements: [producaoId, subprodId, numeroItem, Number(qtdNecessaria) || 0, custoMedio, setorComponentes] }
                    );
                }
            }

            // Se o roteiro operacional foi encontrado, insere as etapas correspondentes na tabela operacao_producao
            if (operacaoId) {
                // Etapas do roteiro na ordem de execução (SEQUENCIA), a mesma ordem da árvore mostrada no gerador
                const itens = (await roteiroServico.etapasDoRoteiro(operacaoId)).map((e) => ({ ...e, CODIGO: e.codigo, FERRAMENTA: e.ferramenta }));

                if (itens && itens.length > 0) {
                    // Monta mapa de configurações editadas pelo usuário (tempos e vínculos), casadas pelo código da etapa
                    // (opFront.etapa = itemoperacao.CODIGO); sem o código (tela antiga), pela posição. Etapa que não é do
                    // roteiro usado (ex.: o roteiro mudou depois de abrir a tela) é ignorada e a etapa fica como no roteiro.
                    const configsEditadas = {};
                    if (Array.isArray(item.operacoes) && item.operacoes.length > 0) {
                        const daEtapa = new Set(itens.map((e) => Number(e.CODIGO)));
                        item.operacoes.forEach((opFront, idx) => {
                            const etapa = Number(opFront.etapa) || 0;
                            const alvo = etapa ? (daEtapa.has(etapa) ? etapa : null) : (itens[idx] ? itens[idx].CODIGO : null);
                            if (alvo) {
                                configsEditadas[alvo] = {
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
                        // Código de barras da operação no formato do desktop (GerarCodBarrasOperacao)
                        const codBarras = roteiroServico.codigoBarrasOperacao(producaoId, codigoOp);

                        const config = configsEditadas[codigoOp] || {};
                        const tempoPrev = config.time || operacaoItem.tempo_prev;
                        const codRecurso = config.recurso || operacaoItem.cod_recurso || 1;
                        const codCelula = config.celula || operacaoItem.cod_celula_ter || 1;
                        // Célula, máquina e recurso escolhidos no gerador valem só para esta operação da OP, como o desktop
                        // (CadProducao.pas grava em operacao_producao): os cadastros de máquinas e recursos e o roteiro não mudam.
                        // A máquina não tem coluna própria na operação: vale o recurso escolhido (que aponta para a máquina).

                        // Duração da etapa como o desktop: o tempo previsto da etapa como está, sem multiplicar pela quantidade
                        // (CadProducao.pas soma os TEMPO_PREV na previsão de término), mais o setup da etapa (decisão do SAX Web)
                        const duracaoEtapaMinutos = parseTimeToMinutes(tempoPrev) + parseTimeToMinutes(operacaoItem.setup);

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
                            correnteInicio = new Date(dataInicioOp);
                            correnteInicio.setMinutes(correnteInicio.getMinutes() + duracaoEtapaMinutos);
                            dataPrevisaoOp = new Date(correnteInicio);
                        } else {
                            dataInicioOp = new Date(correnteInicio);
                            correnteInicio.setMinutes(correnteInicio.getMinutes() + duracaoEtapaMinutos);
                            dataPrevisaoOp = new Date(correnteInicio);
                        }

                        const [resultInsertOp] = await consultaTx(
                            `INSERT INTO operacao_producao (PRODUCAO, COD_BARRAS, SEQUENCIA, CODIGO_OP, OPERACAO, TEMPO_PREV, COD_RECURSO, COD_CELULA_TER, SETUP, LOTE_PADRAO, FERRAMENTA, DESCRICAO, TIPO_LINHA, LINHA_PRODUCAO, TEMPO_PADRAO, SOBREPOSICAO, TEMPO_SOBRE, SITUACAO, DATA_INICIO, DATA_FIM) 
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NÃO INICIADA', ?, ?);`,
                            {
                                // Cópia da etapa do roteiro, como o desktop (CadProducao.pas): sequência, setup, lote padrão, linha e sobreposição
                                replacements: [
                                    producaoId,
                                    codBarras,
                                    Number(operacaoItem.sequencia) || itemSequencial,
                                    codigoOp,
                                    operacaoId,
                                    tempoPrev || '00:01:00',
                                    codRecurso,
                                    codCelula,
                                    operacaoItem.setup || '00:00:00',
                                    Number(operacaoItem.lote_padrao) || 0,
                                    operacaoItem.FERRAMENTA !== undefined && operacaoItem.FERRAMENTA !== null ? operacaoItem.FERRAMENTA : 0,
                                    operacaoItem.descricao || '',
                                    operacaoItem.tipo_linha || '',
                                    operacaoItem.linha_producao || '',
                                    operacaoItem.tempo_padrao || '00:00:00',
                                    operacaoItem.sobreposicao || 'SIM',
                                    operacaoItem.tempo_sobre || '',
                                    formatMySqlDate(dataInicioOp),
                                    formatMySqlDate(dataPrevisaoOp)
                                ]
                            }
                        );

                        const operacaoProducaoId = resultInsertOp;
                        // Etapa com conjunto (em vez de ferramenta): o tipo vai junto para a operação, quando a base já tem a coluna
                        if (operacaoItem.ferramenta_tipo === 'C' && await roteiroServico.temColuna('operacao_producao', 'FERRAMENTA_TIPO')) {
                            await consultaTx(`UPDATE operacao_producao SET FERRAMENTA_TIPO = 'C' WHERE Id = ?;`, { replacements: [operacaoProducaoId] });
                        }

                        const pad = (n) => String(n).padStart(2, '0');
                        const dataInicioFormatada = `${dataInicioOp.getFullYear()}-${pad(dataInicioOp.getMonth() + 1)}-${pad(dataInicioOp.getDate())}`;
                        const horaInicioFormatada = `${pad(dataInicioOp.getHours())}:${pad(dataInicioOp.getMinutes())}:${pad(dataInicioOp.getSeconds())}`;

                        const dataFimFormatada = `${dataPrevisaoOp.getFullYear()}-${pad(dataPrevisaoOp.getMonth() + 1)}-${pad(dataPrevisaoOp.getDate())}`;
                        const horaFimFormatada = `${pad(dataPrevisaoOp.getHours())}:${pad(dataPrevisaoOp.getMinutes())}:${pad(dataPrevisaoOp.getSeconds())}`;

                        // apontamento_detalhe guarda só os apontamentos reais (início/fim, produzido, perdido), ligados à operação
                        // pelo código de barras (LIG_ID_OPERACAO = COD_BARRAS), e nasce quando o operador inicia o apontamento,
                        // como no desktop. A programação da etapa fica em operacao_producao (DATA_INICIO/DATA_FIM) e em apontamento.

                        // Cabeçalho do apontamento da operação; PRIORIDADE = ordem da etapa (usada pela próxima operação automática)
                        await consultaTx(
                            `INSERT INTO apontamento (PRODUCAO, ITEM, PRIORIDADE, COD_BARRAS, OPERACAO, DATA_INICIO, DATA_TERMINO, HORA_INICIO, HORA_TERMINO, TEMPO_PREV, SITUACAO, OPERACAO_PRODUCAO_ID)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NAO INICIADA', ?);`,
                            {
                                replacements: [
                                    producaoId,
                                    itemSequencial,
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
                    await consultaTx(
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
                quantidade: qtd,
                roteiro: roteiroProduto ? { numero: roteiroProduto.numero, origem: roteiroProduto.origem, grupo: roteiroProduto.grupo ? roteiroProduto.grupo.nome : '' } : null
            });
        }

        await transacao.commit();
        transacao = null;
        res.json({
            success: true,
            message: "Ordens de produção geradas com sucesso.",
            data: opsGeradas
        });
    } catch (error) {
        if (transacao) await transacao.rollback().catch(() => {});
        if (error instanceof ErroGeracao) return res.status(422).json({ success: false, message: `Nenhuma OP foi gerada. ${error.message}` });
        console.error("[IMPORTADOR API] Erro ao gerar ordens de produção:", error);
        res.status(500).json({
            success: false,
            message: "Erro interno ao gerar ordens de produção.",
            error: error.message
        });
    }
};
