const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");
const db_publico = require("../../databases/sq_publico");
const { QueryTypes } = require("sequelize");

function getSchemas() {
    return {
        financeiro: db_financeiro.config.database,
        publico: db_publico.config.database,
        principal: db_principal.config.database
    };
}

/**
 * Normaliza e formata datas para YYYY-MM-DD
 */
function formatarData(raw) {
    if (!raw) return null;
    const clean = raw.replace(/\D/g, "");
    if (clean.length >= 8) {
        return `${clean.substring(0, 4)}-${clean.substring(4, 6)}-${clean.substring(6, 8)}`;
    }
    return raw;
}

/**
 * Extrai o valor de uma tag SGML/XML em OFX
 */
function getTagValue(tag, block) {
    if (!block) return null;
    const regex = new RegExp("<" + tag + ">([^<\\r\\n]+)", "i");
    const match = block.match(regex);
    return match ? match[1].trim() : null;
}

/**
 * Parser para arquivos OFX (SGML e XML)
 */
function parseOfx(content) {
    if (!content || typeof content !== "string") {
        throw new Error("Conteúdo do arquivo OFX inválido ou vazio");
    }

    const bankId = getTagValue("BANKID", content) || "";
    const branchId = getTagValue("BRANCHID", content) || "";
    const acctId = getTagValue("ACCTID", content) || "";
    const dtStart = formatarData(getTagValue("DTSTART", content));
    const dtEnd = formatarData(getTagValue("DTEND", content));

    const trnRegex = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>)|(?=<\/BANKTRANLIST>)|$)/gi;
    const transactions = [];
    let match;

    while ((match = trnRegex.exec(content)) !== null) {
        const block = match[1];
        if (!block || !block.trim()) continue;

        const trnType = getTagValue("TRNTYPE", block);
        const dtPosted = formatarData(getTagValue("DTPOSTED", block));
        const rawAmt = getTagValue("TRNAMT", block);
        const fitid = getTagValue("FITID", block);
        const checknum = getTagValue("CHECKNUM", block) || "";
        const refnum = getTagValue("REFNUM", block) || "";
        const memo = getTagValue("MEMO", block) || getTagValue("NAME", block) || "Lançamento bancário";

        if (rawAmt !== null) {
            const numAmt = parseFloat(rawAmt.replace(",", "."));
            if (!isNaN(numAmt)) {
                const isDebit = numAmt < 0 || (trnType && trnType.toUpperCase() === "DEBIT");
                const docFinal = checknum || refnum || "";

                // Tentar extrair CPF/CNPJ do memo se houver
                const cnpjCpfMatch = memo.match(/\d{2,3}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}|\d{3}\.?\d{3}\.?\d{3}-?\d{2}/);
                const cnpjCpf = cnpjCpfMatch ? cnpjCpfMatch[0].replace(/\D/g, "") : null;

                transactions.push({
                    fitid: fitid || `TX_${Date.now()}_${transactions.length + 1}`,
                    type: isDebit ? "D" : "C",
                    date: dtPosted || new Date().toISOString().substring(0, 10),
                    amount: Math.abs(numAmt),
                    rawAmount: numAmt,
                    memo: memo.trim(),
                    checknum: docFinal,
                    cnpjCpf: cnpjCpf
                });
            }
        }
    }

    return {
        bankId,
        branchId,
        acctId,
        dtStart,
        dtEnd,
        transactions
    };
}

/**
 * Garante registros padrão em cad_extratobanco_tipo e cad_extratobanco_texto
 */
async function garantirTiposETextos() {
    const schemas = getSchemas();

    const tipos = await db_publico.query(
        `SELECT CODIGO, DESCRICAO, TIPO_TEXTO FROM ${schemas.publico}.cad_extratobanco_tipo`,
        { type: QueryTypes.SELECT }
    );

    if (tipos.length === 0) {
        await db_publico.query(`
            INSERT INTO ${schemas.publico}.cad_extratobanco_tipo (CODIGO, DESCRICAO, TIPO_TEXTO) VALUES
            (1, "Tarifa", "T"),
            (2, "Fornecedor", "F"),
            (3, "Cliente", "C"),
            (4, "Banco", "B")
        `);
    }

    const textos = await db_publico.query(
        `SELECT CODIGO, DESCRICAO, TIPO_TEXTO_ID, GERA_CONTAS_A_PAGAR FROM ${schemas.publico}.cad_extratobanco_texto`,
        { type: QueryTypes.SELECT }
    );

    if (textos.length === 0) {
        await db_publico.query(`
            INSERT INTO ${schemas.publico}.cad_extratobanco_texto (CODIGO, BANCO, DESCRICAO, TIPO_TEXTO_ID, HISTORICO, GERA_CONTAS_A_PAGAR) VALUES
            (1, "000", "IOF", 1, "Débito IOF bancário", "S"),
            (2, "000", "TARIFA", 1, "Tarifa de serviços bancários", "S"),
            (3, "000", "RENDIMENTO", 4, "Rendimento de aplicação financeira", "N")
        `);
    }
}

/**
 * Localiza a conta de movimento em ct_mvto compatível com o OFX ou a conta_id informada
 */
async function buscarContaMovimento(contaId, bankId, branchId, acctId) {
    const schemas = getSchemas();

    if (contaId) {
        const [conta] = await db_financeiro.query(
            `SELECT CODIGO, NOME, BANCO, AGENCIA, CONTA, BANKID, BRANCHID, ACCTID 
             FROM ${schemas.financeiro}.ct_mvto WHERE CODIGO = :contaId`,
            { type: QueryTypes.SELECT, replacements: { contaId } }
        );
        if (conta) return conta;
    }

    if (acctId) {
        const cleanAcct = acctId.replace(/\D/g, "");
        const [conta] = await db_financeiro.query(
            `SELECT CODIGO, NOME, BANCO, AGENCIA, CONTA, BANKID, BRANCHID, ACCTID 
             FROM ${schemas.financeiro}.ct_mvto 
             WHERE REPLACE(REPLACE(CONTA, '-', ''), ' ', '') LIKE :cleanAcct
                OR REPLACE(REPLACE(ACCTID, '-', ''), ' ', '') LIKE :cleanAcct
             LIMIT 1`,
            { type: QueryTypes.SELECT, replacements: { cleanAcct: `%${cleanAcct}%` } }
        );
        if (conta) return conta;
    }

    // Retorna a primeira conta bancária ativa como fallback
    const [primeiraConta] = await db_financeiro.query(
        `SELECT CODIGO, NOME, BANCO, AGENCIA, CONTA, BANKID, BRANCHID, ACCTID 
         FROM ${schemas.financeiro}.ct_mvto 
         WHERE BANCO <> '000-0' AND BANCO <> '' 
         ORDER BY CODIGO ASC LIMIT 1`,
        { type: QueryTypes.SELECT }
    );

    return primeiraConta || null;
}

/**
 * Importa o arquivo OFX, persiste nas 4 tabelas e gera a conciliação comparativa
 */
async function importarECompararOfx({ filename, content, contaId }) {
    const schemas = getSchemas();
    await garantirTiposETextos();

    const parsed = parseOfx(content);
    if (!parsed.transactions || parsed.transactions.length === 0) {
        throw new Error("Nenhuma transação financeira encontrada no arquivo OFX.");
    }

    // Identificar a conta movimento
    const contaMovimento = await buscarContaMovimento(contaId, parsed.bankId, parsed.branchId, parsed.acctId);
    const ctMovtoId = contaMovimento ? contaMovimento.CODIGO : null;

    // Calcular totais de crédito e débito
    let totalC = 0;
    let totalD = 0;
    let datas = [];

    parsed.transactions.forEach(t => {
        if (t.type === "C") totalC += t.amount;
        if (t.type === "D") totalD += t.amount;
        if (t.date) datas.push(t.date);
    });

    datas.sort();
    const dataInicio = parsed.dtStart || (datas.length > 0 ? datas[0] : new Date().toISOString().substring(0, 10));
    const dataFinal = parsed.dtEnd || (datas.length > 0 ? datas[datas.length - 1] : new Date().toISOString().substring(0, 10));

    // Validação de duplicidade de arquivo OFX para não importar o mesmo arquivo mais de uma vez
    const checkDuplicadoQuery = `
        SELECT CODIGO, ARQUIVO, DATE_FORMAT(DATA_IMPORTACAO, '%d/%m/%Y') AS DATA_IMPORTACAO_FMT,
               DATA_INICIO, DATA_FINAL, VALOR_TOTAL_C_ARQUIVO, VALOR_TOTAL_D_ARQUIVO
        FROM ${schemas.publico}.cad_extratobanco_tabela
        WHERE (
            -- Mesmo nome de arquivo e mesmo período
            (ARQUIVO = :arquivo AND DATA_INICIO = :dataInicio AND DATA_FINAL = :dataFinal)
            -- OU mesmo nome de arquivo e mesmos totais de crédito e débito
            OR (ARQUIVO = :arquivo AND CAST(VALOR_TOTAL_C_ARQUIVO AS DECIMAL(18,2)) = CAST(:totalC AS DECIMAL(18,2)) AND CAST(VALOR_TOTAL_D_ARQUIVO AS DECIMAL(18,2)) = CAST(:totalD AS DECIMAL(18,2)))
            -- OU mesmo período e mesmos totais (caso o arquivo tenha sido renomeado)
            OR (
                DATA_INICIO = :dataInicio 
                AND DATA_FINAL = :dataFinal 
                AND CAST(VALOR_TOTAL_C_ARQUIVO AS DECIMAL(18,2)) = CAST(:totalC AS DECIMAL(18,2)) 
                AND CAST(VALOR_TOTAL_D_ARQUIVO AS DECIMAL(18,2)) = CAST(:totalD AS DECIMAL(18,2))
                ${ctMovtoId ? 'AND (CT_MOVTO_ID = :ctMovtoId OR CT_MOVTO_ID IS NULL)' : ''}
            )
        )
        ORDER BY CODIGO DESC
        LIMIT 1
    `;

    const [extratoDuplicado] = await db_publico.query(checkDuplicadoQuery, {
        type: QueryTypes.SELECT,
        replacements: {
            arquivo: filename || "extrato.ofx",
            dataInicio: dataInicio,
            dataFinal: dataFinal,
            totalC: totalC.toFixed(2),
            totalD: totalD.toFixed(2),
            ctMovtoId: ctMovtoId
        }
    });

    if (extratoDuplicado) {
        const dataFmt = extratoDuplicado.DATA_IMPORTACAO_FMT || 'data anterior';
        const err = new Error(`Este arquivo OFX já foi importado anteriormente (Extrato #${extratoDuplicado.CODIGO} - "${extratoDuplicado.ARQUIVO}" importado em ${dataFmt}).`);
        err.codigo = 'OFX_DUPLICADO';
        err.extratoId = extratoDuplicado.CODIGO;
        throw err;
    }

    // Inserir cabeçalho em cad_extratobanco_tabela
    const dataHoje = new Date().toISOString().substring(0, 10);
    const insertTabelaQuery = `
        INSERT INTO ${schemas.publico}.cad_extratobanco_tabela 
        (ARQUIVO, BANCO, AGENCIA, CONTA, DATA_IMPORTACAO, DATA_INICIO, DATA_FINAL, CONCILIADO, VALOR_TOTAL_C_ARQUIVO, VALOR_TOTAL_D_ARQUIVO, CT_MOVTO_ID)
        VALUES 
        (:arquivo, :banco, :agencia, :conta, :dataImportacao, :dataInicio, :dataFinal, 'N', :totalC, :totalD, :ctMovtoId)
    `;

    const [tabelaResult] = await db_publico.query(insertTabelaQuery, {
        type: QueryTypes.INSERT,
        replacements: {
            arquivo: filename || "extrato.ofx",
            banco: parsed.bankId || (contaMovimento ? contaMovimento.BANCO : ""),
            agencia: parsed.branchId || (contaMovimento ? contaMovimento.AGENCIA : ""),
            conta: parsed.acctId || (contaMovimento ? contaMovimento.CONTA : ""),
            dataImportacao: dataHoje,
            dataInicio: dataInicio,
            dataFinal: dataFinal,
            totalC: totalC.toFixed(2),
            totalD: totalD.toFixed(2),
            ctMovtoId: ctMovtoId
        }
    });

    const extratoTabelaId = tabelaResult;

    // Carregar regras de textos configurados em cad_extratobanco_texto
    const regrasTexto = await db_publico.query(
        `SELECT CODIGO, DESCRICAO, TIPO_TEXTO_ID, GERA_CONTAS_A_PAGAR 
         FROM ${schemas.publico}.cad_extratobanco_texto`,
        { type: QueryTypes.SELECT }
    );

    // Inserir linhas em cad_extratobanco_linhas
    const linhasInseridas = [];
    for (const tx of parsed.transactions) {
        let tipoTextoId = null;
        let geraContasPagar = "N";

        // Verificar correspondência com textos configurados
        const memoUpper = (tx.memo || "").toUpperCase();
        for (const regra of regrasTexto) {
            if (regra.DESCRICAO && memoUpper.includes(regra.DESCRICAO.toUpperCase())) {
                tipoTextoId = regra.TIPO_TEXTO_ID;
                geraContasPagar = regra.GERA_CONTAS_A_PAGAR || "N";
                break;
            }
        }

        const insertLinhaQuery = `
            INSERT INTO ${schemas.publico}.cad_extratobanco_linhas
            (CAD_EXTRATOBANCO_ID, ID_REGISTRO, TIPO, DATA, VALOR, DESCRICAO, NUMERO_DOCUMENTO, CONCILIADO, MV_CONTA_ID, TIPO_TEXTO_ID, PAGAR_ID, CNPJ_CPF)
            VALUES
            (:extratoId, :idRegistro, :tipo, :data, :valor, :descricao, :documento, 'N', NULL, :tipoTextoId, 0, :cnpjCpf)
        `;

        const [linhaId] = await db_publico.query(insertLinhaQuery, {
            type: QueryTypes.INSERT,
            replacements: {
                extratoId: extratoTabelaId,
                idRegistro: tx.fitid,
                tipo: tx.type,
                data: tx.date,
                valor: tx.amount.toFixed(2),
                descricao: tx.memo,
                documento: tx.checknum,
                tipoTextoId: tipoTextoId,
                cnpjCpf: tx.cnpjCpf
            }
        });

        linhasInseridas.push({
            CODIGO: linhaId,
            CAD_EXTRATOBANCO_ID: extratoTabelaId,
            ID_REGISTRO: tx.fitid,
            TIPO: tx.type,
            DATA: tx.date,
            VALOR: tx.amount,
            DESCRICAO: tx.memo,
            NUMERO_DOCUMENTO: tx.checknum,
            TIPO_TEXTO_ID: tipoTextoId,
            GERA_CONTAS_PAGAR: geraContasPagar,
            CNPJ_CPF: tx.cnpjCpf
        });
    }

    // Executar a comparação com títulos a pagar e a receber
    const resultadoComparacao = await executarComparacaoTitulos(
        extratoTabelaId,
        linhasInseridas,
        dataInicio,
        dataFinal,
        contaMovimento
    );

    return {
        extrato: {
            id: extratoTabelaId,
            arquivo: filename,
            banco: parsed.bankId || (contaMovimento ? contaMovimento.BANCO : ""),
            agencia: parsed.branchId || (contaMovimento ? contaMovimento.AGENCIA : ""),
            conta: parsed.acctId || (contaMovimento ? contaMovimento.CONTA : ""),
            conta_nome: contaMovimento ? contaMovimento.NOME : "Conta Bancária",
            data_inicio: dataInicio,
            data_final: dataFinal,
            valor_total_c: totalC,
            valor_total_d: totalD
        },
        ...resultadoComparacao
    };
}

/**
 * Realiza o cruzamento dos lançamentos do OFX com títulos em ct_pagar e ct_receb
 */
async function executarComparacaoTitulos(extratoId, linhas, dataInicio, dataFinal, contaMovimento) {
    const schemas = getSchemas();

    // Janela de datas com margem de 30 dias antes e depois
    const dtIniObj = new Date(dataInicio);
    dtIniObj.setDate(dtIniObj.getDate() - 30);
    const dtMinStr = dtIniObj.toISOString().substring(0, 10);

    const dtFimObj = new Date(dataFinal);
    dtFimObj.setDate(dtFimObj.getDate() + 30);
    const dtMaxStr = dtFimObj.toISOString().substring(0, 10);

    // Buscar títulos a pagar em aberto
    const titulosPagar = await db_financeiro.query(`
        SELECT 
            CP.CODIGO, 
            CP.DOCUMENTO, 
            CAST(CP.VALOR AS DECIMAL(18,2)) AS VALOR, 
            DATE_FORMAT(CP.VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, 
            CP.VALOR_PAGO, 
            CONVERT(CP.HISTORICO USING utf8) AS HISTORICO,
            COALESCE(CF.RAZAO_SOCIAL, CF.NOME_FANTASIA, 'Fornecedor Diversos') AS PESSOA,
            'pagar' AS TIPO_TITULO
        FROM ${schemas.financeiro}.ct_pagar CP
        LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
        WHERE (CP.VALOR_PAGO IS NULL OR CP.VALOR_PAGO = 0)
          AND CP.VENCIMENTO BETWEEN :dtMinStr AND :dtMaxStr
        ORDER BY CP.VENCIMENTO ASC
    `, {
        type: QueryTypes.SELECT,
        replacements: { dtMinStr, dtMaxStr }
    });

    // Buscar títulos a receber em aberto
    const titulosReceber = await db_financeiro.query(`
        SELECT 
            CR.CODIGO, 
            CR.DOCUMENTO, 
            CAST(CR.VALOR AS DECIMAL(18,2)) AS VALOR, 
            DATE_FORMAT(CR.VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, 
            CR.VALOR_PAGO, 
            CONVERT(CR.HISTORICO USING utf8) AS HISTORICO,
            COALESCE(CC.NOME, 'Cliente Diversos') AS PESSOA,
            'receber' AS TIPO_TITULO
        FROM ${schemas.financeiro}.ct_receb CR
        LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
        WHERE (CR.VALOR_PAGO IS NULL OR CR.VALOR_PAGO = 0)
          AND CR.VENCIMENTO BETWEEN :dtMinStr AND :dtMaxStr
        ORDER BY CR.VENCIMENTO ASC
    `, {
        type: QueryTypes.SELECT,
        replacements: { dtMinStr, dtMaxStr }
    });

    const usedTitlesPagar = new Set();
    const usedTitlesReceber = new Set();

    const matched = [];
    const partial = [];
    const unmatched = [];

    // Função auxiliar para normalizar texto
    const normalizar = (txt) => (txt || "").toLowerCase().replace(/[^a-z0-9]/g, "");

    for (const linha of linhas) {
        const isCredito = linha.TIPO === "C";
        const valorBanco = parseFloat(linha.VALOR);
        const listaTitulos = isCredito ? titulosReceber : titulosPagar;
        const usedTitles = isCredito ? usedTitlesReceber : usedTitlesPagar;

        const memoNorm = normalizar(linha.DESCRICAO);
        const docNorm = normalizar(linha.NUMERO_DOCUMENTO);

        let matchExato = null;
        let matchDivergente = null;

        // 1. Procurar correspondência exata (mesmo valor com tolerância de 1 centavo)
        for (const titulo of listaTitulos) {
            if (usedTitles.has(titulo.CODIGO)) continue;

            const valorTitulo = parseFloat(titulo.VALOR);
            const diffValor = Math.abs(valorBanco - valorTitulo);

            if (diffValor < 0.01) {
                const titDocNorm = normalizar(titulo.DOCUMENTO);
                const titPessoaNorm = normalizar(titulo.PESSOA);

                // Se houver coincidência de documento ou pessoa no memo, é match com alta prioridade
                const bateDocumento = titDocNorm.length >= 3 && (memoNorm.includes(titDocNorm) || docNorm.includes(titDocNorm));
                const batePessoa = titPessoaNorm.length >= 4 && memoNorm.includes(titPessoaNorm);

                if (bateDocumento || batePessoa) {
                    matchExato = titulo;
                    break;
                }

                if (!matchExato) {
                    matchExato = titulo;
                }
            }
        }

        if (matchExato) {
            usedTitles.add(matchExato.CODIGO);
            matched.push({
                bankId: linha.CODIGO,
                idRegistro: linha.ID_REGISTRO,
                date: linha.DATA,
                desc: linha.DESCRICAO,
                amount: isCredito ? valorBanco : -valorBanco,
                rawAmount: valorBanco,
                type: linha.TIPO,
                title: {
                    id: matchExato.CODIGO,
                    desc: matchExato.HISTORICO || matchExato.DOCUMENTO || `Título #${matchExato.CODIGO}`,
                    person: matchExato.PESSOA,
                    doc: matchExato.DOCUMENTO || `ID-${matchExato.CODIGO}`,
                    amount: isCredito ? parseFloat(matchExato.VALOR) : -parseFloat(matchExato.VALOR),
                    rawAmount: parseFloat(matchExato.VALOR),
                    dueDate: matchExato.VENCIMENTO,
                    type: matchExato.TIPO_TITULO
                },
                status: "matched"
            });
            continue;
        }

        // 2. Procurar divergência de valores (documento ou nome coincidente, mas valores diferentes)
        for (const titulo of listaTitulos) {
            if (usedTitles.has(titulo.CODIGO)) continue;

            const titDocNorm = normalizar(titulo.DOCUMENTO);
            const titPessoaNorm = normalizar(titulo.PESSOA);
            const valorTitulo = parseFloat(titulo.VALOR);

            const bateDocumento = titDocNorm.length >= 4 && (memoNorm.includes(titDocNorm) || docNorm.includes(titDocNorm));
            const batePessoa = titPessoaNorm.length >= 5 && memoNorm.includes(titPessoaNorm);

            if (bateDocumento || batePessoa) {
                matchDivergente = titulo;
                break;
            }

            // Caso haja valor aproximado (até 15% de diferença de desconto/juros) com data próxima
            const diffPct = Math.abs(valorBanco - valorTitulo) / valorTitulo;
            if (diffPct <= 0.15 && Math.abs(new Date(linha.DATA) - new Date(titulo.VENCIMENTO)) <= 15 * 86400000) {
                if (!matchDivergente) {
                    matchDivergente = titulo;
                }
            }
        }

        if (matchDivergente) {
            usedTitles.add(matchDivergente.CODIGO);
            const valorTitulo = parseFloat(matchDivergente.VALOR);
            const diff = isCredito ? (valorBanco - valorTitulo) : (valorTitulo - valorBanco);

            partial.push({
                bankId: linha.CODIGO,
                idRegistro: linha.ID_REGISTRO,
                date: linha.DATA,
                desc: linha.DESCRICAO,
                amount: isCredito ? valorBanco : -valorBanco,
                rawAmount: valorBanco,
                type: linha.TIPO,
                title: {
                    id: matchDivergente.CODIGO,
                    desc: matchDivergente.HISTORICO || matchDivergente.DOCUMENTO || `Título #${matchDivergente.CODIGO}`,
                    person: matchDivergente.PESSOA,
                    doc: matchDivergente.DOCUMENTO || `ID-${matchDivergente.CODIGO}`,
                    amount: isCredito ? valorTitulo : -valorTitulo,
                    rawAmount: valorTitulo,
                    dueDate: matchDivergente.VENCIMENTO,
                    type: matchDivergente.TIPO_TITULO
                },
                diff: diff,
                status: "partial"
            });
            continue;
        }

        // 3. Não identificado
        unmatched.push({
            bankId: linha.CODIGO,
            idRegistro: linha.ID_REGISTRO,
            date: linha.DATA,
            desc: linha.DESCRICAO,
            amount: isCredito ? valorBanco : -valorBanco,
            rawAmount: valorBanco,
            type: linha.TIPO,
            tipoTextoId: linha.TIPO_TEXTO_ID,
            geraContasPagar: linha.GERA_CONTAS_PAGAR,
            status: "unmatched"
        });
    }

    // Totalizadores dos cards de resumo
    const sumMatched = matched.reduce((acc, item) => acc + Math.abs(item.rawAmount), 0);
    const sumPartial = partial.reduce((acc, item) => acc + Math.abs(item.rawAmount), 0);
    const sumUnmatched = unmatched.reduce((acc, item) => acc + Math.abs(item.rawAmount), 0);
    const sumTotal = sumMatched + sumPartial + sumUnmatched;

    return {
        summary: {
            matched: {
                count: matched.length,
                total: sumMatched
            },
            partial: {
                count: partial.length,
                total: sumPartial
            },
            unmatched: {
                count: unmatched.length,
                total: sumUnmatched
            },
            total: {
                count: linhas.length,
                total: sumTotal
            }
        },
        matched,
        partial,
        unmatched
    };
}

/**
 * Carrega um extrato previamente importado e refaz a comparação
 */
async function obterExtratoEComparar(extratoId) {
    const schemas = getSchemas();
    const [extrato] = await db_publico.query(
        `SELECT T.*, CM.NOME AS CONTA_NOME
         FROM ${schemas.publico}.cad_extratobanco_tabela T
         LEFT JOIN ${schemas.financeiro}.ct_mvto CM ON CM.CODIGO = T.CT_MOVTO_ID
         WHERE T.CODIGO = :extratoId`,
        { type: QueryTypes.SELECT, replacements: { extratoId } }
    );

    if (!extrato) return null;

    const linhas = await db_publico.query(
        `SELECT L.*, TX.GERA_CONTAS_A_PAGAR
         FROM ${schemas.publico}.cad_extratobanco_linhas L
         LEFT JOIN ${schemas.publico}.cad_extratobanco_texto TX ON TX.TIPO_TEXTO_ID = L.TIPO_TEXTO_ID
         WHERE L.CAD_EXTRATOBANCO_ID = :extratoId
         ORDER BY L.DATA ASC, L.CODIGO ASC`,
        { type: QueryTypes.SELECT, replacements: { extratoId } }
    );

    const contaMovimento = {
        CODIGO: extrato.CT_MOVTO_ID,
        NOME: extrato.CONTA_NOME
    };

    const comparacao = await executarComparacaoTitulos(
        extratoId,
        linhas.map(l => ({
            CODIGO: l.CODIGO,
            CAD_EXTRATOBANCO_ID: l.CAD_EXTRATOBANCO_ID,
            ID_REGISTRO: l.ID_REGISTRO,
            TIPO: l.TIPO,
            DATA: l.DATA,
            VALOR: l.VALOR,
            DESCRICAO: l.DESCRICAO,
            NUMERO_DOCUMENTO: l.NUMERO_DOCUMENTO,
            TIPO_TEXTO_ID: l.TIPO_TEXTO_ID,
            GERA_CONTAS_PAGAR: l.GERA_CONTAS_A_PAGAR || "N",
            CNPJ_CPF: l.CNPJ_CPF
        })),
        extrato.DATA_INICIO,
        extrato.DATA_FINAL,
        contaMovimento
    );

    return {
        extrato: {
            id: extrato.CODIGO,
            arquivo: extrato.ARQUIVO,
            banco: extrato.BANCO,
            agencia: extrato.AGENCIA,
            conta: extrato.CONTA,
            conta_nome: extrato.CONTA_NOME || "Conta Bancária",
            data_inicio: extrato.DATA_INICIO,
            data_final: extrato.DATA_FINAL,
            valor_total_c: parseFloat(extrato.VALOR_TOTAL_C_ARQUIVO || 0),
            valor_total_d: parseFloat(extrato.VALOR_TOTAL_D_ARQUIVO || 0)
        },
        ...comparacao
    };
}

/**
 * Lista os extratos OFX já importados
 */
async function listarExtratosOfx() {
    const schemas = getSchemas();
    return await db_publico.query(`
        SELECT 
            T.CODIGO,
            T.ARQUIVO,
            T.BANCO,
            T.AGENCIA,
            T.CONTA,
            DATE_FORMAT(T.DATA_IMPORTACAO, '%d/%m/%Y') AS DATA_IMPORTACAO_FMT,
            DATE_FORMAT(T.DATA_INICIO, '%d/%m/%Y') AS DATA_INICIO_FMT,
            DATE_FORMAT(T.DATA_FINAL, '%d/%m/%Y') AS DATA_FINAL_FMT,
            T.VALOR_TOTAL_C_ARQUIVO,
            T.VALOR_TOTAL_D_ARQUIVO,
            CM.NOME AS CONTA_NOME,
            (SELECT COUNT(*) FROM ${schemas.publico}.cad_extratobanco_linhas L WHERE L.CAD_EXTRATOBANCO_ID = T.CODIGO) AS TOTAL_LINHAS
        FROM ${schemas.publico}.cad_extratobanco_tabela T
        LEFT JOIN ${schemas.financeiro}.ct_mvto CM ON CM.CODIGO = T.CT_MOVTO_ID
        ORDER BY T.CODIGO DESC
        LIMIT 20
    `, { type: QueryTypes.SELECT });
}

/**
 * Busca títulos abertos (a pagar ou a receber) para vinculação manual ou múltipla
 */
async function buscarTitulosAbertos({ tipo = "pagar", busca = "", dtInicio, dtFim, limit = 200 }) {
    const schemas = getSchemas();
    const isPagar = tipo === "pagar" || tipo === "D" || tipo === "P";
    const limiteNum = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 1000);

    const replacements = { limiteNum };
    let filtroBusca = "";
    if (busca && busca.trim()) {
        replacements.termo = `%${busca.trim()}%`;
        if (isPagar) {
            filtroBusca = `AND (CP.DOCUMENTO LIKE :termo OR CONVERT(CP.HISTORICO USING utf8) LIKE :termo OR CF.RAZAO_SOCIAL LIKE :termo OR CF.NOME_FANTASIA LIKE :termo OR CAST(CP.VALOR AS CHAR) LIKE :termo)`;
        } else {
            filtroBusca = `AND (CR.DOCUMENTO LIKE :termo OR CONVERT(CR.HISTORICO USING utf8) LIKE :termo OR CC.NOME LIKE :termo OR CAST(CR.VALOR AS CHAR) LIKE :termo)`;
        }
    }

    let filtroData = "";
    if (dtInicio && dtFim) {
        replacements.dtInicio = dtInicio;
        replacements.dtFim = dtFim;
        filtroData = isPagar ? `AND CP.VENCIMENTO BETWEEN :dtInicio AND :dtFim` : `AND CR.VENCIMENTO BETWEEN :dtInicio AND :dtFim`;
    }

    if (isPagar) {
        return await db_financeiro.query(`
            SELECT 
                CP.CODIGO, 
                CP.DOCUMENTO, 
                CAST(CP.VALOR AS DECIMAL(18,2)) AS VALOR, 
                DATE_FORMAT(CP.VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, 
                DATE_FORMAT(CP.VENCIMENTO, '%d/%m/%Y') AS VENCIMENTO_FMT,
                CP.VALOR_PAGO, 
                CONVERT(CP.HISTORICO USING utf8) AS HISTORICO,
                COALESCE(CF.RAZAO_SOCIAL, CF.NOME_FANTASIA, 'Fornecedor Diversos') AS PESSOA,
                'pagar' AS TIPO_TITULO
            FROM ${schemas.financeiro}.ct_pagar CP
            LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
            WHERE (CP.VALOR_PAGO IS NULL OR CP.VALOR_PAGO = 0)
              ${filtroBusca}
              ${filtroData}
            ORDER BY CP.VENCIMENTO DESC, CP.CODIGO DESC
            LIMIT :limiteNum
        `, {
            type: QueryTypes.SELECT,
            replacements
        });
    } else {
        return await db_financeiro.query(`
            SELECT 
                CR.CODIGO, 
                CR.DOCUMENTO, 
                CAST(CR.VALOR AS DECIMAL(18,2)) AS VALOR, 
                DATE_FORMAT(CR.VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, 
                DATE_FORMAT(CR.VENCIMENTO, '%d/%m/%Y') AS VENCIMENTO_FMT,
                CR.VALOR_PAGO, 
                CONVERT(CR.HISTORICO USING utf8) AS HISTORICO,
                COALESCE(CC.NOME, 'Cliente Diversos') AS PESSOA,
                'receber' AS TIPO_TITULO
            FROM ${schemas.financeiro}.ct_receb CR
            LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
            WHERE (CR.VALOR_PAGO IS NULL OR CR.VALOR_PAGO = 0)
              ${filtroBusca}
              ${filtroData}
            ORDER BY CR.VENCIMENTO DESC, CR.CODIGO DESC
            LIMIT :limiteNum
        `, {
            type: QueryTypes.SELECT,
            replacements
        });
    }
}

module.exports = {
    parseOfx,
    garantirTiposETextos,
    buscarContaMovimento,
    importarECompararOfx,
    obterExtratoEComparar,
    listarExtratosOfx,
    buscarTitulosAbertos
};
