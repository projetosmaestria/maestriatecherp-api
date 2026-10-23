const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");
const db_publico = require("../../databases/sq_publico");
const { QueryTypes, Op } = require("sequelize");
const contasMovimento = require("../../models/financeiro/contas_movimento");
const Filial = require("../../models/parametro/empresa");
const fetch = globalThis.fetch || require("node-fetch");

// URL de Homologação da TecnoSpeed (ativo no momento):
const OPEN_FINANCE_API = 'https://staging.pagamentobancario.com.br/api/v1';

// URL de Produção da TecnoSpeed (comentado para homologação):
// const OPEN_FINANCE_API = 'https://api.pagamentobancario.com.br/api/v1';

const HEADERS_BASE = {
    'cnpjsh': '15551588000149',
    'tokensh': 'd0a7c35f9d7092c10da23f05c32bb36f',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
    'Accept': 'application/json, text/plain, */*',
    'Content-Type': 'application/json'
};

function getSchemas() {
    return {
        financeiro: db_financeiro.config.database,
        publico: db_publico.config.database,
        principal: db_principal.config.database
    };
}

/**
 * Retorna as datas de início e fim no fuso horário de Brasília (America/Sao_Paulo).
 * dateEnd: dia atual (YYYY-MM-DD)
 * dateStart: dois dias para trás referente ao dia atual (YYYY-MM-DD)
 */
function obterPeriodoConsulta() {
    const hoje = new Date();
    const dateEnd = hoje.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

    const doisDiasAtras = new Date(hoje);
    doisDiasAtras.setDate(doisDiasAtras.getDate() - 2);
    const dateStart = doisDiasAtras.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

    return { dateStart, dateEnd };
}

/**
 * Normaliza os dados de uma transação recebida do Open Finance (TecnoSpeed)
 */
function normalizarTransacao(rawTx, conta) {
    const rawId = rawTx.transactionId || rawTx.id || rawTx.fitid || rawTx.uniqueId || rawTx.checknum || null;

    let data = rawTx.date || rawTx.transactionDate || rawTx.bookingDate || rawTx.data || null;
    if (data) {
        data = String(data).substring(0, 10);
    }

    let valor = rawTx.amount !== undefined ? parseFloat(rawTx.amount) : (rawTx.valor !== undefined ? parseFloat(rawTx.valor) : 0);
    let tipo = 'C';

    const tipoStr = String(rawTx.transactionType || rawTx.type || rawTx.operationType || '').toUpperCase();
    if (tipoStr.includes('D') || tipoStr.includes('DEBIT') || tipoStr.includes('SAIDA') || tipoStr.includes('P')) {
        tipo = 'D';
    } else if (tipoStr.includes('C') || tipoStr.includes('CREDIT') || tipoStr.includes('ENTRADA') || tipoStr.includes('R')) {
        tipo = 'C';
    } else if (valor < 0) {
        tipo = 'D';
    } else {
        tipo = 'C';
    }

    valor = Math.abs(valor);

    const descricao = String(rawTx.description || rawTx.memo || rawTx.descricao || rawTx.historico || rawTx.name || '').trim();

    // Tratamento de documento
    let documento = '';
    if (rawTx.documentNumber && typeof rawTx.documentNumber === 'object') {
        documento = String(rawTx.documentNumber.value || '');
    } else if (rawTx.documentNumber) {
        documento = String(rawTx.documentNumber);
    } else if (rawTx.numeroDocumento || rawTx.checknum || rawTx.documento) {
        documento = String(rawTx.numeroDocumento || rawTx.checknum || rawTx.documento);
    }

    // Tratamento de CPF / CNPJ da contraparte ou da transação
    let cnpjCpf = null;
    if (rawTx.documentNumber && typeof rawTx.documentNumber === 'object' && rawTx.documentNumber.value) {
        cnpjCpf = String(rawTx.documentNumber.value).replace(/\D/g, '');
    } else if (rawTx.participantReceiver && rawTx.participantReceiver.documentNumber && rawTx.participantReceiver.documentNumber.value) {
        cnpjCpf = String(rawTx.participantReceiver.documentNumber.value).replace(/\D/g, '');
    } else if (rawTx.participantPayer && rawTx.participantPayer.documentNumber && rawTx.participantPayer.documentNumber.value) {
        cnpjCpf = String(rawTx.participantPayer.documentNumber.value).replace(/\D/g, '');
    } else if (rawTx.cpfCnpj || rawTx.cnpjCpf || rawTx.counterpartCpfCnpj) {
        cnpjCpf = String(rawTx.cpfCnpj || rawTx.cnpjCpf || rawTx.counterpartCpfCnpj).replace(/\D/g, '');
    }

    // Identificador único para integridade no banco
    const idRegistro = rawId ? String(rawId) : `OF_${conta.codigo}_${data}_${tipo}_${valor.toFixed(2)}_${descricao.substring(0, 30).replace(/\s+/g, '_')}`;

    return {
        idRegistro,
        data,
        valor,
        tipo,
        descricao,
        documento,
        cnpjCpf
    };
}

/**
 * Extrai a lista de transações a partir da estrutura JSON retornada pela TecnoSpeed
 * Suporta formatos de:
 * 1. GET /statement/openfinance/{uniqueId} -> transaction { credit: [], debit: [] } e transactionDuplicated
 * 2. GET /statement/transactions/openfinance -> data { credit: [], debit: [] }
 * 3. Arrays diretos ou outros formatos padronizados
 */
function extrairListaTransacoes(json) {
    if (!json) return [];
    if (Array.isArray(json)) return json;

    const lista = [];

    // Formato com credit e debit dentro de data (listStatementOpenfinanceTransactions)
    if (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
        if (Array.isArray(json.data.credit)) lista.push(...json.data.credit);
        if (Array.isArray(json.data.debit)) lista.push(...json.data.debit);
    }

    // Formato com transaction e transactionDuplicated (getStatementOpenfinanceById)
    if (json.transaction && typeof json.transaction === 'object') {
        if (Array.isArray(json.transaction.credit)) lista.push(...json.transaction.credit);
        if (Array.isArray(json.transaction.debit)) lista.push(...json.transaction.debit);
    }
    if (json.transactionDuplicated && typeof json.transactionDuplicated === 'object') {
        if (Array.isArray(json.transactionDuplicated.credit)) lista.push(...json.transactionDuplicated.credit);
        if (Array.isArray(json.transactionDuplicated.debit)) lista.push(...json.transactionDuplicated.debit);
    }

    if (lista.length > 0) return lista;

    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.transactions)) return json.transactions;
    if (Array.isArray(json.statement)) return json.statement;
    if (Array.isArray(json.bankStatement)) return json.bankStatement;
    if (Array.isArray(json.items)) return json.items;

    if (json.accounts && Array.isArray(json.accounts)) {
        let items = [];
        json.accounts.forEach(acc => {
            if (Array.isArray(acc.transactions)) items.push(...acc.transactions);
            else if (Array.isArray(acc.statement)) items.push(...acc.statement);
        });
        if (items.length) return items;
    }

    return [];
}

/**
 * Consulta a lista de protocolos de extrato já gerados no Open Finance
 * GET /api/v1/statement/openfinance
 */
async function listarProtocolosOpenFinance(cnpjLimpo, dateStart, dateEnd) {
    const headers = {
        ...HEADERS_BASE,
        'payercpfcnpj': cnpjLimpo
    };

    const url = `${OPEN_FINANCE_API}/statement/openfinance?dateStart=${dateStart}&dateEnd=${dateEnd}&pageLimit=50&page=1`;
    try {
        const response = await fetch(url, { method: 'GET', headers });
        if (!response.ok) {
            console.warn(`[Open Finance Service] Aviso ao listar protocolos (HTTP ${response.status})`);
            return [];
        }
        const json = await response.json();
        return (json && Array.isArray(json.data)) ? json.data : [];
    } catch (error) {
        console.error('[Open Finance Service] Erro ao listar protocolos Open Finance:', error.message);
        return [];
    }
}

/**
 * Cria um novo protocolo de extrato bancário no Open Finance
 * POST /api/v1/statement/openfinance
 */
async function criarProtocoloOpenFinance(accountHash, cnpjLimpo, dateStart, dateEnd) {
    const headers = {
        ...HEADERS_BASE,
        'payercpfcnpj': cnpjLimpo
    };

    const url = `${OPEN_FINANCE_API}/statement/openfinance`;
    const body = {
        accountHash: accountHash,
        today: false,
        dateStart: dateStart,
        dateEnd: dateEnd,
        statementType: "BANK"
    };

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(body)
        });

        const text = await response.text();
        let json = null;
        try { json = JSON.parse(text); } catch (e) {}

        if (response.ok || response.status === 201) {
            return json || { uniqueId: text, status: 'PROCESSING' };
        } else {
            console.warn(`[Open Finance Service] Aviso ao criar protocolo (HTTP ${response.status}):`, text);
            return json || { error: text, status: 'FAILED' };
        }
    } catch (error) {
        console.error('[Open Finance Service] Erro ao criar protocolo Open Finance:', error.message);
        return { error: error.message, status: 'FAILED' };
    }
}

/**
 * Consulta os dados e transações de um protocolo específico pelo uniqueId
 * GET /api/v1/statement/openfinance/{uniqueId}
 */
async function consultarProtocoloOpenFinance(uniqueId, cnpjLimpo) {
    if (!uniqueId) return null;

    const headers = {
        ...HEADERS_BASE,
        'payercpfcnpj': cnpjLimpo
    };

    const url = `${OPEN_FINANCE_API}/statement/openfinance/${encodeURIComponent(uniqueId)}`;
    try {
        const response = await fetch(url, { method: 'GET', headers });
        if (!response.ok) {
            console.warn(`[Open Finance Service] Aviso ao consultar protocolo ${uniqueId} (HTTP ${response.status})`);
            return null;
        }
        return await response.json();
    } catch (error) {
        console.error(`[Open Finance Service] Erro ao consultar protocolo ${uniqueId}:`, error.message);
        return null;
    }
}

/**
 * Consulta as transações de extrato Open Finance diretamente pela rota de transações
 * GET /api/v1/statement/transactions/openfinance
 */
async function consultarTransacoesOpenFinance(accountHash, cnpjLimpo, dateStart, dateEnd) {
    const headers = {
        ...HEADERS_BASE,
        'payercpfcnpj': cnpjLimpo
    };

    const url = `${OPEN_FINANCE_API}/statement/transactions/openfinance?accountHash=${encodeURIComponent(accountHash)}&dateStart=${dateStart}&dateEnd=${dateEnd}&pageLimit=50`;
    try {
        const response = await fetch(url, { method: 'GET', headers });
        if (!response.ok) {
            return null;
        }
        return await response.json();
    } catch (error) {
        console.error(`[Open Finance Service] Erro ao consultar transações Open Finance:`, error.message);
        return null;
    }
}

/**
 * Salva as transações recebidas no banco de dados (tabelas cad_extratobanco_tabela e cad_extratobanco_linhas)
 * Garantindo o controle de pendências e proteção contra duplicidade de conciliação
 */
async function salvarTransacoesNoBanco(conta, transacoes, dateStart, dateEnd, schemas, regrasTexto) {
    const dataHoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

    // 1. Busca se já existe um extrato aberto de Open Finance para esta conta
    const [extratoAberto] = await db_publico.query(
        `SELECT CODIGO, ARQUIVO, DATA_INICIO, DATA_FINAL, VALOR_TOTAL_C_ARQUIVO, VALOR_TOTAL_D_ARQUIVO, CONCILIADO
         FROM ${schemas.publico}.cad_extratobanco_tabela
         WHERE CT_MOVTO_ID = :contaId 
           AND ARQUIVO LIKE 'Open Finance%' 
           AND (CONCILIADO = 'N' OR CONCILIADO IS NULL)
         ORDER BY CODIGO DESC
         LIMIT 1`,
        {
            type: QueryTypes.SELECT,
            replacements: { contaId: conta.codigo }
        }
    );

    let extratoId = extratoAberto ? extratoAberto.CODIGO : null;

    if (!extratoId) {
        const nomeArquivo = `Open Finance - ${conta.nome || 'Conta ' + conta.codigo}`;
        const insertTabelaQuery = `
            INSERT INTO ${schemas.publico}.cad_extratobanco_tabela 
            (ARQUIVO, BANCO, AGENCIA, CONTA, DATA_IMPORTACAO, DATA_INICIO, DATA_FINAL, CONCILIADO, VALOR_TOTAL_C_ARQUIVO, VALOR_TOTAL_D_ARQUIVO, CT_MOVTO_ID)
            VALUES 
            (:arquivo, :banco, :agencia, :conta, :dataImportacao, :dataInicio, :dataFinal, 'N', 0, 0, :ctMovtoId)
        `;
        const [tabelaResult] = await db_publico.query(insertTabelaQuery, {
            type: QueryTypes.INSERT,
            replacements: {
                arquivo: nomeArquivo,
                banco: conta.banco || '',
                agencia: conta.agencia || '',
                conta: conta.conta || '',
                dataImportacao: dataHoje,
                dataInicio: dateStart,
                dataFinal: dateEnd,
                ctMovtoId: conta.codigo
            }
        });
        extratoId = tabelaResult;
    }

    // 2. Inserção de linhas e controle de duplicidade
    let totalNovas = 0;
    let totalIgnoradas = 0;

    for (const rawTx of transacoes) {
        const tx = normalizarTransacao(rawTx, conta);
        if (!tx.data || isNaN(tx.valor)) {
            continue;
        }

        // Verifica se a transação já foi inserida para esta conta em qualquer extrato ou no extrato atual
        const [linhaExistente] = await db_publico.query(
            `SELECT L.CODIGO, L.CONCILIADO 
             FROM ${schemas.publico}.cad_extratobanco_linhas L
             JOIN ${schemas.publico}.cad_extratobanco_tabela T ON T.CODIGO = L.CAD_EXTRATOBANCO_ID
             WHERE T.CT_MOVTO_ID = :contaId AND L.ID_REGISTRO = :idRegistro
             LIMIT 1`,
            {
                type: QueryTypes.SELECT,
                replacements: {
                    contaId: conta.codigo,
                    idRegistro: tx.idRegistro
                }
            }
        );

        if (linhaExistente) {
            // Se já existe no banco (conciliada 'S' ou pendente 'N'), protege o status e ignora nova inserção
            totalIgnoradas++;
            continue;
        }

        // Identifica correspondência com regras de textos configurados (cad_extratobanco_texto)
        let tipoTextoId = null;
        const memoUpper = (tx.descricao || '').toUpperCase();
        for (const regra of regrasTexto) {
            if (regra.DESCRICAO && memoUpper.includes(regra.DESCRICAO.toUpperCase())) {
                tipoTextoId = regra.TIPO_TEXTO_ID;
                break;
            }
        }

        // Insere a nova linha como pendente (CONCILIADO = 'N')
        await db_publico.query(
            `INSERT INTO ${schemas.publico}.cad_extratobanco_linhas
             (CAD_EXTRATOBANCO_ID, ID_REGISTRO, TIPO, DATA, VALOR, DESCRICAO, NUMERO_DOCUMENTO, CONCILIADO, MV_CONTA_ID, TIPO_TEXTO_ID, PAGAR_ID, CNPJ_CPF)
             VALUES
             (:extratoId, :idRegistro, :tipo, :data, :valor, :descricao, :documento, 'N', NULL, :tipoTextoId, 0, :cnpjCpf)`,
            {
                type: QueryTypes.INSERT,
                replacements: {
                    extratoId: extratoId,
                    idRegistro: tx.idRegistro,
                    tipo: tx.tipo,
                    data: tx.data,
                    valor: tx.valor.toFixed(2),
                    descricao: tx.descricao,
                    documento: tx.documento,
                    tipoTextoId: tipoTextoId,
                    cnpjCpf: tx.cnpjCpf
                }
            }
        );
        totalNovas++;
    }

    // 3. Atualiza os totais acumulados e o período em cad_extratobanco_tabela
    const [totais] = await db_publico.query(
        `SELECT 
             COALESCE(SUM(CASE WHEN TIPO = 'C' THEN VALOR ELSE 0 END), 0) AS totalC,
             COALESCE(SUM(CASE WHEN TIPO = 'D' THEN VALOR ELSE 0 END), 0) AS totalD,
             MIN(DATA) AS minData,
             MAX(DATA) AS maxData,
             COUNT(CASE WHEN CONCILIADO = 'N' OR CONCILIADO IS NULL THEN 1 END) AS pendentes,
             COUNT(CASE WHEN CONCILIADO = 'S' THEN 1 END) AS conciliadas,
             COUNT(*) AS totalLinhas
         FROM ${schemas.publico}.cad_extratobanco_linhas
         WHERE CAD_EXTRATOBANCO_ID = :extratoId`,
        {
            type: QueryTypes.SELECT,
            replacements: { extratoId }
        }
    );

    const pendentesCount = totais ? parseInt(totais.pendentes, 10) : 0;
    const conciliadasCount = totais ? parseInt(totais.conciliadas, 10) : 0;
    const totalLinhasCount = totais ? parseInt(totais.totalLinhas, 10) : 0;
    const statusExtrato = (totalLinhasCount > 0 && pendentesCount === 0) ? 'S' : 'N';
    const dataInicioFmt = totais && totais.minData ? totais.minData : dateStart;
    const dataFinalFmt = totais && totais.maxData ? totais.maxData : dateEnd;

    await db_publico.query(
        `UPDATE ${schemas.publico}.cad_extratobanco_tabela
         SET VALOR_TOTAL_C_ARQUIVO = :totalC,
             VALOR_TOTAL_D_ARQUIVO = :totalD,
             DATA_INICIO = :dataInicio,
             DATA_FINAL = :dataFinal,
             CONCILIADO = :statusConciliado,
             DATA_IMPORTACAO = :dataHoje
         WHERE CODIGO = :extratoId`,
        {
            type: QueryTypes.UPDATE,
            replacements: {
                totalC: parseFloat(totais.totalC || 0).toFixed(2),
                totalD: parseFloat(totais.totalD || 0).toFixed(2),
                dataInicio: dataInicioFmt,
                dataFinal: dataFinalFmt,
                statusConciliado: statusExtrato,
                dataHoje: dataHoje,
                extratoId: extratoId
            }
        }
    );

    return {
        extratoId,
        novas: totalNovas,
        ignoradas: totalIgnoradas,
        pendentes: pendentesCount,
        conciliadas: conciliadasCount,
        totalLinhas: totalLinhasCount
    };
}

/**
 * Executa a rotina completa de sincronização do Open Finance para todas as contas habilitadas
 */
async function sincronizarExtratosOpenFinance() {
    const schemas = getSchemas();
    const { dateStart, dateEnd } = obterPeriodoConsulta();

    console.log(`[Open Finance Service] Iniciando consulta de extratos. Período: ${dateStart} até ${dateEnd}`);

    // Busca contas ativas com Open Finance habilitado e com hash configurado
    const contasHabilitadas = await contasMovimento.findAll({
        where: {
            ativa: 'S',
            open_finance: 1,
            openfinance_hash: {
                [Op.and]: [
                    { [Op.ne]: null },
                    { [Op.ne]: '' }
                ]
            }
        }
    });

    console.log(`[Open Finance Service] Contas habilitadas encontradas: ${contasHabilitadas.length}`);

    if (contasHabilitadas.length === 0) {
        return {
            mensagem: "Nenhuma conta bancária habilitada no Open Finance encontrada.",
            processadas: 0,
            dateStart,
            dateEnd
        };
    }

    // Carrega regras de categorização de texto em cad_extratobanco_texto
    const regrasTexto = await db_publico.query(
        `SELECT CODIGO, DESCRICAO, TIPO_TEXTO_ID, GERA_CONTAS_A_PAGAR 
         FROM ${schemas.publico}.cad_extratobanco_texto`,
        { type: QueryTypes.SELECT }
    ).catch(e => {
        console.warn("[Open Finance Service] Não foi possível carregar regras de cad_extratobanco_texto:", e.message);
        return [];
    });

    const resultados = [];

    for (const conta of contasHabilitadas) {
        const accountHash = conta.openfinance_hash;
        console.log(`[Open Finance Service] Processando conta ${conta.codigo} - ${conta.nome} (Hash: ${accountHash})`);

        // Busca empresa vinculada à conta para resgatar o CNPJ
        const empresa = await Filial.findOne({ where: { codigo: conta.filial } });
        const cnpjLimpo = empresa ? String(empresa.cnpj || '').replace(/\D/g, '') : '';

        try {
            // 1. Consulta se tem protocolos para o pagador no período
            const protocolos = await listarProtocolosOpenFinance(cnpjLimpo, dateStart, dateEnd);

            // Localiza protocolo correspondente ao accountHash desta conta
            const protocoloExistente = protocolos.find(p => p.accountHash === accountHash && (p.type === 'bank' || !p.type));

            let transacoes = [];
            let statusExecucao = 'sem_transacoes';
            let uniqueIdProtocolo = null;
            let statusProtocolo = null;

            if (protocoloExistente) {
                uniqueIdProtocolo = protocoloExistente.uniqueId;
                statusProtocolo = protocoloExistente.status;
                console.log(`[Open Finance Service] Protocolo existente encontrado para conta ${conta.codigo}: ${uniqueIdProtocolo} (Status: ${statusProtocolo})`);

                if (statusProtocolo === 'SUCCESS') {
                    // Protocolo já processado com sucesso: busca o extrato do protocolo
                    const extratoJson = await consultarProtocoloOpenFinance(uniqueIdProtocolo, cnpjLimpo);
                    transacoes = extrairListaTransacoes(extratoJson);

                    // Se não retornou transações no objeto do protocolo, consulta o endpoint consolidado de transações
                    if (transacoes.length === 0) {
                        const txsGeraisJson = await consultarTransacoesOpenFinance(accountHash, cnpjLimpo, dateStart, dateEnd);
                        transacoes = extrairListaTransacoes(txsGeraisJson);
                    }
                    statusExecucao = transacoes.length > 0 ? 'sucesso' : 'sem_transacoes';
                } else if (statusProtocolo === 'PROCESSING') {
                    // Protocolo ainda em processamento: consulta para verificar se já concluiu
                    const extratoJson = await consultarProtocoloOpenFinance(uniqueIdProtocolo, cnpjLimpo);
                    if (extratoJson && extratoJson.statement && extratoJson.statement.status === 'SUCCESS') {
                        transacoes = extrairListaTransacoes(extratoJson);
                        statusExecucao = transacoes.length > 0 ? 'sucesso' : 'sem_transacoes';
                    } else {
                        statusExecucao = 'protocolo_em_processamento';
                    }
                } else if (statusProtocolo === 'FAILED') {
                    // Falhou anteriormente: cria um novo protocolo
                    console.log(`[Open Finance Service] Protocolo anterior falhou (${protocoloExistente.reason || 'FAILED'}). Solicitando novo protocolo...`);
                    const novoProtocolo = await criarProtocoloOpenFinance(accountHash, cnpjLimpo, dateStart, dateEnd);
                    uniqueIdProtocolo = novoProtocolo ? (novoProtocolo.uniqueId || novoProtocolo.protocol) : null;
                    statusExecucao = 'protocolo_solicitado';

                    // Aguarda 5 segundos para tentar obter o extrato imediatamente
                    if (uniqueIdProtocolo) {
                        await new Promise(r => setTimeout(r, 5000));
                        const extratoNovo = await consultarProtocoloOpenFinance(uniqueIdProtocolo, cnpjLimpo);
                        if (extratoNovo && extratoNovo.statement && extratoNovo.statement.status === 'SUCCESS') {
                            transacoes = extrairListaTransacoes(extratoNovo);
                            if (transacoes.length > 0) statusExecucao = 'sucesso';
                        }
                    }
                }
            } else {
                // NÃO tem protocolo para esta conta: tem que criar
                console.log(`[Open Finance Service] Nenhum protocolo encontrado para conta ${conta.codigo}. Criando protocolo...`);
                const novoProtocolo = await criarProtocoloOpenFinance(accountHash, cnpjLimpo, dateStart, dateEnd);
                uniqueIdProtocolo = novoProtocolo ? (novoProtocolo.uniqueId || novoProtocolo.protocol) : null;
                statusExecucao = 'protocolo_solicitado';

                // Aguarda 5 segundos caso o sandbox ou a instituição responda de imediato
                if (uniqueIdProtocolo) {
                    await new Promise(r => setTimeout(r, 5000));
                    const extratoNovo = await consultarProtocoloOpenFinance(uniqueIdProtocolo, cnpjLimpo);
                    if (extratoNovo && extratoNovo.statement && extratoNovo.statement.status === 'SUCCESS') {
                        transacoes = extrairListaTransacoes(extratoNovo);
                        if (transacoes.length > 0) statusExecucao = 'sucesso';
                    } else {
                        const txsGeraisJson = await consultarTransacoesOpenFinance(accountHash, cnpjLimpo, dateStart, dateEnd);
                        const txsGerais = extrairListaTransacoes(txsGeraisJson);
                        if (txsGerais.length > 0) {
                            transacoes = txsGerais;
                            statusExecucao = 'sucesso';
                        }
                    }
                }
            }

            if (transacoes && Array.isArray(transacoes) && transacoes.length > 0) {
                const salvo = await salvarTransacoesNoBanco(conta, transacoes, dateStart, dateEnd, schemas, regrasTexto);
                resultados.push({
                    contaId: conta.codigo,
                    contaNome: conta.nome,
                    status: "sucesso",
                    protocolo: uniqueIdProtocolo,
                    novasTransacoes: salvo.novas,
                    transacoesIgnoradas: salvo.ignoradas,
                    pendentesTotal: salvo.pendentes,
                    conciliadasTotal: salvo.conciliadas,
                    extratoId: salvo.extratoId
                });
            } else {
                resultados.push({
                    contaId: conta.codigo,
                    contaNome: conta.nome,
                    status: statusExecucao,
                    protocolo: uniqueIdProtocolo,
                    novasTransacoes: 0,
                    transacoesIgnoradas: 0
                });
            }

        } catch (errConta) {
            console.error(`[Open Finance Service] Erro ao processar conta ${conta.codigo}:`, errConta);
            resultados.push({
                contaId: conta.codigo,
                contaNome: conta.nome,
                status: "erro",
                error: errConta.message
            });
        }
    }

    return {
        dateStart,
        dateEnd,
        totalContasHabilitadas: contasHabilitadas.length,
        resultados
    };
}

/**
 * Retorna a lista de contas habilitadas no Open Finance e o resumo de lançamentos pendentes
 */
async function obterResumoContasOpenFinance() {
    const schemas = getSchemas();

    // 1. Busca contas ativas habilitadas no Open Finance
    const contas = await contasMovimento.findAll({
        where: {
            ativa: 'S',
            open_finance: 1
        },
        order: [['codigo', 'ASC']]
    });

    if (!contas || contas.length === 0) {
        return {
            totalGeralPendentes: 0,
            totalContas: 0,
            contas: []
        };
    }

    const contasIds = contas.map(c => c.codigo);

    // 2. Busca nomes das filiais
    const filiaisIds = [...new Set(contas.map(c => c.filial).filter(Boolean))];
    let filiaisMap = {};
    if (filiaisIds.length > 0) {
        const filiais = await Filial.findAll({
            where: { codigo: { [Op.in]: filiaisIds } },
            attributes: ['codigo', 'razao_social', 'nome_fantasia', 'nome_reduz']
        });
        filiais.forEach(f => {
            filiaisMap[f.codigo] = f.nome_reduz || f.nome_fantasia || f.razao_social || `Filial ${f.codigo}`;
        });
    }

    // 3. Busca resumo de pendências de todas as contas em cad_extratobanco
    const extratosResumo = await db_publico.query(`
        SELECT 
            T.CT_MOVTO_ID AS conta_id,
            COALESCE(SUM(CASE WHEN L.CODIGO IS NOT NULL AND (L.CONCILIADO = 'N' OR L.CONCILIADO IS NULL) THEN 1 ELSE 0 END), 0) AS pendentes,
            COALESCE(SUM(CASE WHEN L.CODIGO IS NOT NULL AND L.CONCILIADO = 'S' THEN 1 ELSE 0 END), 0) AS conciliadas,
            COUNT(L.CODIGO) AS total_linhas,
            MAX(T.CODIGO) AS ultimo_extrato_id,
            MAX(T.DATA_IMPORTACAO) AS data_importacao,
            MIN(T.DATA_INICIO) AS data_inicio,
            MAX(T.DATA_FINAL) AS data_final
        FROM ${schemas.publico}.cad_extratobanco_tabela T
        LEFT JOIN ${schemas.publico}.cad_extratobanco_linhas L ON L.CAD_EXTRATOBANCO_ID = T.CODIGO
        WHERE T.CT_MOVTO_ID IN (:contasIds)
          AND T.ARQUIVO LIKE 'Open Finance%'
        GROUP BY T.CT_MOVTO_ID
    `, {
        type: QueryTypes.SELECT,
        replacements: { contasIds }
    }).catch(e => {
        console.warn("[Open Finance Service] Erro ao buscar resumo de extratos no banco público:", e.message);
        return [];
    });

    const extratosMap = {};
    extratosResumo.forEach(row => {
        extratosMap[row.conta_id] = row;
    });

    let totalGeralPendentes = 0;
    const listaContas = [];

    for (const c of contas) {
        const ext = extratosMap[c.codigo] || null;
        const pendentes = ext ? parseInt(ext.pendentes, 10) : 0;
        const conciliadas = ext ? parseInt(ext.conciliadas, 10) : 0;
        const totalLinhas = ext ? parseInt(ext.total_linhas, 10) : 0;

        totalGeralPendentes += pendentes;

        listaContas.push({
            codigo: c.codigo,
            filial: c.filial,
            filialNome: filiaisMap[c.filial] || `Filial ${c.filial}`,
            nome: c.nome,
            banco: c.banco,
            agencia: c.agencia,
            conta: c.conta,
            openfinanceHash: c.openfinance_hash,
            openfinanceId: c.openfinance_id,
            extratoId: ext ? ext.ultimo_extrato_id : null,
            dataInicio: ext && ext.data_inicio ? String(ext.data_inicio).substring(0, 10) : null,
            dataFinal: ext && ext.data_final ? String(ext.data_final).substring(0, 10) : null,
            dataImportacao: ext && ext.data_importacao ? String(ext.data_importacao).substring(0, 10) : null,
            pendentes: pendentes,
            conciliadas: conciliadas,
            totalLinhas: totalLinhas
        });
    }

    return {
        totalGeralPendentes,
        totalContas: listaContas.length,
        contas: listaContas
    };
}

module.exports = {
    OPEN_FINANCE_API,
    sincronizarExtratosOpenFinance,
    obterPeriodoConsulta,
    obterResumoContasOpenFinance
};
