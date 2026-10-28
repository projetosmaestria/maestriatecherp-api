const db_principal = require("../../databases/sq_principal");
const db_financeiro = require("../../databases/sq_financeiro");
const db_publico = require("../../databases/sq_publico");
const { QueryTypes } = require("sequelize");
const auditoria = require("../../utils/auditoria");
const helper = require("../../utils/helper.util");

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
 * Calcula a diferença em dias entre duas datas (YYYY-MM-DD ou Date)
 */
function calcularDiferencaDias(data1, data2) {
    if (!data1 || !data2) return 999999;
    const d1Str = String(data1).substring(0, 10);
    const d2Str = String(data2).substring(0, 10);
    const d1 = new Date(`${d1Str}T00:00:00`);
    const d2 = new Date(`${d2Str}T00:00:00`);
    if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 999999;
    const diffMs = Math.abs(d1.getTime() - d2.getTime());
    return Math.round(diffMs / (1000 * 60 * 60 * 24));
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

    const seenFitids = new Set();
    const seenSignatures = new Set();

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

                // Previne duplicação de transações bancárias vindas do arquivo OFX
                if (fitid && seenFitids.has(fitid)) {
                    continue;
                }
                const sig = `${dtPosted}|${numAmt.toFixed(2)}|${isDebit ? 'D' : 'C'}|${memo.trim()}|${docFinal}`;
                if (seenSignatures.has(sig)) {
                    continue;
                }
                if (fitid) seenFitids.add(fitid);
                seenSignatures.add(sig);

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

    // Buscar títulos a pagar (abertos, baixados e conciliados)
    const titulosPagar = await db_financeiro.query(`
        SELECT 
            CP.CODIGO, 
            CP.DOCUMENTO, 
            CAST(CP.VALOR AS DECIMAL(18,2)) AS VALOR, 
            DATE_FORMAT(CP.VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, 
            CP.VALOR_PAGO, 
            DATE_FORMAT(CP.DATA_PGTO, '%Y-%m-%d') AS DATA_PGTO,
            (CASE WHEN (CP.VALOR_PAGO > 0 OR (CP.DATA_PGTO IS NOT NULL AND CP.DATA_PGTO NOT IN ('0000-00-00', '1899-12-30') AND CP.DATA_PGTO > '1900-01-01')) THEN 1 ELSE 0 END) AS IS_BAIXADO,
            (CASE WHEN EXISTS (
                SELECT 1 FROM ${schemas.financeiro}.contas_mvtos CTM 
                INNER JOIN ${schemas.financeiro}.mv_conta MC ON MC.CODIGO = CTM.MVTO_CONTA 
                WHERE CTM.CT_PAGAR_RECEB = CP.CODIGO AND CTM.PAGAR_RECEB = 'P' 
                  AND MC.CONCILIADO = 'S'
            ) THEN 1 ELSE 0 END) AS IS_CONCILIADO,
            CONVERT(CP.HISTORICO USING utf8) AS HISTORICO,
            COALESCE(CF.RAZAO_SOCIAL, CF.NOME_FANTASIA, 'Fornecedor Diversos') AS PESSOA,
            NULL AS NUM_BLOQUETO,
            'pagar' AS TIPO_TITULO
        FROM ${schemas.financeiro}.ct_pagar CP
        LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
        WHERE CP.VENCIMENTO BETWEEN :dtMinStr AND :dtMaxStr
        ORDER BY CP.VENCIMENTO ASC
    `, {
        type: QueryTypes.SELECT,
        replacements: { dtMinStr, dtMaxStr }
    });

    // Buscar títulos a receber (abertos, baixados e conciliados)
    const titulosReceber = await db_financeiro.query(`
        SELECT 
            CR.CODIGO, 
            CR.DOCUMENTO, 
            CAST(CR.VALOR AS DECIMAL(18,2)) AS VALOR, 
            DATE_FORMAT(CR.VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, 
            CR.VALOR_PAGO, 
            DATE_FORMAT(CR.DATA_PGTO, '%Y-%m-%d') AS DATA_PGTO,
            (CASE WHEN (CR.VALOR_PAGO > 0 OR (CR.DATA_PGTO IS NOT NULL AND CR.DATA_PGTO NOT IN ('0000-00-00', '1899-12-30') AND CR.DATA_PGTO > '1900-01-01')) THEN 1 ELSE 0 END) AS IS_BAIXADO,
            (CASE WHEN EXISTS (
                SELECT 1 FROM ${schemas.financeiro}.contas_mvtos CTM 
                INNER JOIN ${schemas.financeiro}.mv_conta MC ON MC.CODIGO = CTM.MVTO_CONTA 
                WHERE CTM.CT_PAGAR_RECEB = CR.CODIGO AND CTM.PAGAR_RECEB = 'R' 
                  AND MC.CONCILIADO = 'S'
            ) THEN 1 ELSE 0 END) AS IS_CONCILIADO,
            CONVERT(CR.HISTORICO USING utf8) AS HISTORICO,
            COALESCE(CC.NOME, 'Cliente Diversos') AS PESSOA,
            CR.NUM_BLOQUETO,
            'receber' AS TIPO_TITULO
        FROM ${schemas.financeiro}.ct_receb CR
        LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
        WHERE CR.VENCIMENTO BETWEEN :dtMinStr AND :dtMaxStr
        ORDER BY CR.VENCIMENTO ASC
    `, {
        type: QueryTypes.SELECT,
        replacements: { dtMinStr, dtMaxStr }
    });

    const usedTitlesPagar = new Set();
    const usedTitlesReceber = new Set();

    // 0. Carregar bloqueios de desvinculação prévia realizados pelo usuário
    let desvinculados = [];
    try {
        desvinculados = await db_publico.query(`
            SELECT LINHA_ID, ID_REGISTRO, TITULO_ID, TIPO_TITULO 
            FROM ${schemas.publico}.cad_extratobanco_desvinculados
        `, { type: QueryTypes.SELECT });
    } catch (errDesv) {
        await db_publico.query(`
            CREATE TABLE IF NOT EXISTS ${schemas.publico}.cad_extratobanco_desvinculados (
                CODIGO INT AUTO_INCREMENT PRIMARY KEY,
                CAD_EXTRATOBANCO_ID INT NULL,
                LINHA_ID INT NULL,
                ID_REGISTRO VARCHAR(100) NULL,
                TITULO_ID INT NOT NULL,
                TIPO_TITULO VARCHAR(20) NOT NULL,
                DATA_DESVINCULO DATETIME DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_linha_titulo (LINHA_ID, TITULO_ID, TIPO_TITULO),
                INDEX idx_fitid_titulo (ID_REGISTRO, TITULO_ID, TIPO_TITULO)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3;
        `);
    }

    const desvinculadosSet = new Set();
    for (const d of desvinculados) {
        const tipoTit = (d.TIPO_TITULO || '').toLowerCase();
        if (d.LINHA_ID) {
            desvinculadosSet.add(`linha_${d.LINHA_ID}_${tipoTit}_${d.TITULO_ID}`);
        }
        if (d.ID_REGISTRO) {
            desvinculadosSet.add(`fitid_${String(d.ID_REGISTRO).trim()}_${tipoTit}_${d.TITULO_ID}`);
        }
    }

    const foiDesvinculado = (linhaItem, titItem) => {
        const titTipo = (titItem.TIPO_TITULO || (linhaItem.TIPO === 'C' ? 'receber' : 'pagar')).toLowerCase();
        const titId = titItem.CODIGO;
        if (linhaItem.CODIGO && desvinculadosSet.has(`linha_${linhaItem.CODIGO}_${titTipo}_${titId}`)) {
            return true;
        }
        if (linhaItem.ID_REGISTRO && desvinculadosSet.has(`fitid_${String(linhaItem.ID_REGISTRO).trim()}_${titTipo}_${titId}`)) {
            return true;
        }
        return false;
    };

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

        // 1. Procurar correspondência exata:
        // - Valor tem que ser exato (diferença menor que 0.01)
        // - Data de vencimento com no máximo 3 dias a mais ou 3 dias a menos em relação à data do extrato
        const candidatosExatos = [];

        for (const titulo of listaTitulos) {
            if (usedTitles.has(titulo.CODIGO)) continue;
            if (foiDesvinculado(linha, titulo)) continue;

            const valorTitulo = parseFloat(titulo.VALOR);
            const centavosBanco = Math.round(valorBanco * 100);
            const centavosTitulo = Math.round(valorTitulo * 100);
            const diffCentavos = Math.abs(centavosBanco - centavosTitulo);

            // Requisito obrigatório: valor rigorosamente exato (estritamente zero centavos de diferença)
            // Se houver qualquer diferença (inclusive 1 centavo, ex: 129,99 x 130,00), NÃO pode ser considerado localizado
            if (diffCentavos === 0) {
                // Requisito obrigatório: vencimento com até 3 dias para mais ou para menos
                const diffDias = calcularDiferencaDias(linha.DATA, titulo.VENCIMENTO);
                if (diffDias <= 3) {
                    const titDocNorm = normalizar(titulo.DOCUMENTO);
                    const titPessoaNorm = normalizar(titulo.PESSOA);

                    const bateDocumento = titDocNorm.length >= 3 && (memoNorm.includes(titDocNorm) || docNorm.includes(titDocNorm));
                    const batePessoa = titPessoaNorm.length >= 4 && memoNorm.includes(titPessoaNorm);

                    let score = 100 - (diffDias * 10);
                    if (bateDocumento) score += 1000;
                    if (batePessoa) score += 500;

                    candidatosExatos.push({
                        titulo,
                        score,
                        diffDias
                    });
                }
            }
        }

        // Se a linha do extrato já possui um título associado (PAGAR_ID previamente gravado)
        if (linha.PAGAR_ID && Number(linha.PAGAR_ID) > 0) {
            const titPreviamenteVinculado = listaTitulos.find(t => t.CODIGO == linha.PAGAR_ID);
            if (titPreviamenteVinculado && !foiDesvinculado(linha, titPreviamenteVinculado)) {
                matchExato = titPreviamenteVinculado;
            }
        }

        if (!matchExato && candidatosExatos.length > 0) {
            candidatosExatos.sort((a, b) => b.score - a.score || a.diffDias - b.diffDias);
            matchExato = candidatosExatos[0].titulo;
        }

        if (matchExato) {
            usedTitles.add(matchExato.CODIGO);

            const isConciliado = Boolean(Number(matchExato.IS_CONCILIADO) === 1);
            const isBaixado = Boolean(Number(matchExato.IS_BAIXADO) === 1);
            let statusDoc = 'localizado';
            let statusDocLabel = 'Localizado';

            if (isConciliado) {
                statusDoc = 'conciliado';
                statusDocLabel = 'Conciliado';
            } else if (isBaixado) {
                statusDoc = 'baixado';
                statusDocLabel = 'Baixado';
            }

            matched.push({
                bankId: linha.CODIGO,
                idRegistro: linha.ID_REGISTRO,
                date: linha.DATA,
                desc: linha.DESCRICAO,
                amount: isCredito ? valorBanco : -valorBanco,
                rawAmount: valorBanco,
                type: linha.TIPO,
                statusDoc: statusDoc,
                statusDocLabel: statusDocLabel,
                title: {
                    id: matchExato.CODIGO,
                    desc: matchExato.HISTORICO || matchExato.DOCUMENTO || `Título #${matchExato.CODIGO}`,
                    person: matchExato.PESSOA,
                    doc: matchExato.DOCUMENTO || `ID-${matchExato.CODIGO}`,
                    amount: isCredito ? parseFloat(matchExato.VALOR) : -parseFloat(matchExato.VALOR),
                    rawAmount: parseFloat(matchExato.VALOR),
                    dueDate: matchExato.VENCIMENTO,
                    type: matchExato.TIPO_TITULO,
                    isBaixado: isBaixado,
                    isConciliado: isConciliado,
                    statusDoc: statusDoc,
                    statusDocLabel: statusDocLabel,
                    valorPago: matchExato.VALOR_PAGO ? parseFloat(matchExato.VALOR_PAGO) : 0,
                    dataPgto: matchExato.DATA_PGTO || null,
                    numBloqueto: matchExato.NUM_BLOQUETO || null
                },
                status: "matched"
            });
            continue;
        }

        // 2. Procurar divergência de valores (documento/nome coincidente, ou valor próximo com vencimento próximo)
        const candidatosDivergentes = [];
        for (const titulo of listaTitulos) {
            if (usedTitles.has(titulo.CODIGO)) continue;
            if (foiDesvinculado(linha, titulo)) continue;

            const titDocNorm = normalizar(titulo.DOCUMENTO);
            const titPessoaNorm = normalizar(titulo.PESSOA);
            const valorTitulo = parseFloat(titulo.VALOR);
            const diffDias = calcularDiferencaDias(linha.DATA, titulo.VENCIMENTO);

            const bateDocumento = titDocNorm.length >= 4 && (memoNorm.includes(titDocNorm) || docNorm.includes(titDocNorm));
            const batePessoa = titPessoaNorm.length >= 5 && memoNorm.includes(titPessoaNorm);

            const centavosBanco = Math.round(valorBanco * 100);
            const centavosTitulo = Math.round(valorTitulo * 100);
            const diffCentavos = Math.abs(centavosBanco - centavosTitulo);
            const diffPct = Math.abs(valorBanco - valorTitulo) / (valorTitulo || 1);

            if (bateDocumento || batePessoa) {
                let score = 5000 - (diffDias * 10);
                if (bateDocumento) score += 2000;
                candidatosDivergentes.push({ titulo, score, diffCentavos, diffDias });
            } else if (diffPct <= 0.15 && diffDias <= 15) {
                // Pontuação baseada na proximidade de valor e vencimento
                let score = 1000 - Math.min(diffCentavos, 500) - (diffDias * 20);
                candidatosDivergentes.push({ titulo, score, diffCentavos, diffDias });
            }
        }

        if (candidatosDivergentes.length > 0) {
            candidatosDivergentes.sort((a, b) => b.score - a.score || a.diffCentavos - b.diffCentavos || a.diffDias - b.diffDias);
            matchDivergente = candidatosDivergentes[0].titulo;
        }

        if (matchDivergente) {
            usedTitles.add(matchDivergente.CODIGO);
            const valorTitulo = parseFloat(matchDivergente.VALOR);
            const diff = isCredito ? (valorBanco - valorTitulo) : (valorTitulo - valorBanco);
            const isConciliado = Boolean(Number(matchDivergente.IS_CONCILIADO) === 1);
            const isBaixado = Boolean(Number(matchDivergente.IS_BAIXADO) === 1);
            let statusDoc = isConciliado ? 'conciliado' : (isBaixado ? 'baixado' : 'divergente');
            let statusDocLabel = isConciliado ? 'Conciliado' : (isBaixado ? 'Baixado' : 'Divergente');

            partial.push({
                bankId: linha.CODIGO,
                idRegistro: linha.ID_REGISTRO,
                date: linha.DATA,
                desc: linha.DESCRICAO,
                amount: isCredito ? valorBanco : -valorBanco,
                rawAmount: valorBanco,
                type: linha.TIPO,
                statusDoc: statusDoc,
                statusDocLabel: statusDocLabel,
                title: {
                    id: matchDivergente.CODIGO,
                    desc: matchDivergente.HISTORICO || matchDivergente.DOCUMENTO || `Título #${matchDivergente.CODIGO}`,
                    person: matchDivergente.PESSOA,
                    doc: matchDivergente.DOCUMENTO || `ID-${matchDivergente.CODIGO}`,
                    amount: isCredito ? valorTitulo : -valorTitulo,
                    rawAmount: valorTitulo,
                    dueDate: matchDivergente.VENCIMENTO,
                    type: matchDivergente.TIPO_TITULO,
                    isBaixado: isBaixado,
                    isConciliado: isConciliado,
                    statusDoc: statusDoc,
                    statusDocLabel: statusDocLabel,
                    valorPago: matchDivergente.VALOR_PAGO ? parseFloat(matchDivergente.VALOR_PAGO) : 0,
                    dataPgto: matchDivergente.DATA_PGTO || null,
                    numBloqueto: matchDivergente.NUM_BLOQUETO || null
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

    // Garantir que nenhum lançamento em unmatched esteja duplicado ou presente em matched/partial
    const idsVinculados = new Set();
    const fitidsVinculados = new Set();
    matched.forEach(m => {
        if (m.bankId) idsVinculados.add(String(m.bankId));
        if (m.idRegistro) fitidsVinculados.add(String(m.idRegistro).trim());
    });
    partial.forEach(p => {
        if (p.bankId) idsVinculados.add(String(p.bankId));
        if (p.idRegistro) fitidsVinculados.add(String(p.idRegistro).trim());
    });

    const seenUnmatchedIds = new Set();
    const seenUnmatchedFitids = new Set();
    const seenUnmatchedSigs = new Set();
    const unmatchedFiltrado = [];

    for (const item of unmatched) {
        const bankIdKey = item.bankId ? String(item.bankId) : null;
        const fitidKey = item.idRegistro ? String(item.idRegistro).trim() : null;
        const valorFmt = Math.abs(parseFloat(item.rawAmount || item.amount || 0)).toFixed(2);
        const descFmt = (item.desc || '').trim().replace(/\s+/g, ' ').toUpperCase();
        const sigKey = `${item.date}|${valorFmt}|${item.type}|${descFmt}`;

        // Se já está vinculado em matched ou partial, não pode figurar em unmatched
        if (bankIdKey && idsVinculados.has(bankIdKey)) continue;
        if (fitidKey && fitidsVinculados.has(fitidKey)) continue;

        // Se já foi visto em unmatched, evita duplicidade
        if (bankIdKey && seenUnmatchedIds.has(bankIdKey)) continue;
        if (fitidKey && seenUnmatchedFitids.has(fitidKey)) continue;
        if (seenUnmatchedSigs.has(sigKey)) continue;

        if (bankIdKey) seenUnmatchedIds.add(bankIdKey);
        if (fitidKey) seenUnmatchedFitids.add(fitidKey);
        seenUnmatchedSigs.add(sigKey);

        unmatchedFiltrado.push(item);
    }

    // Totalizadores dos cards de resumo
    const sumMatched = matched.reduce((acc, item) => acc + Math.abs(item.rawAmount), 0);
    const sumPartial = partial.reduce((acc, item) => acc + Math.abs(item.rawAmount), 0);
    const sumUnmatched = unmatchedFiltrado.reduce((acc, item) => acc + Math.abs(item.rawAmount), 0);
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
                count: unmatchedFiltrado.length,
                total: sumUnmatched
            },
            total: {
                count: matched.length + partial.length + unmatchedFiltrado.length,
                total: sumTotal
            }
        },
        matched,
        partial,
        unmatched: unmatchedFiltrado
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
        `SELECT L.*,
                COALESCE(
                    (SELECT TX.GERA_CONTAS_A_PAGAR 
                     FROM ${schemas.publico}.cad_extratobanco_texto TX 
                     WHERE L.DESCRICAO LIKE CONCAT('%', TX.DESCRICAO, '%') 
                     ORDER BY CHAR_LENGTH(TX.DESCRICAO) DESC 
                     LIMIT 1),
                    'N'
                ) AS GERA_CONTAS_A_PAGAR
         FROM ${schemas.publico}.cad_extratobanco_linhas L
         WHERE L.CAD_EXTRATOBANCO_ID = :extratoId
         ORDER BY L.DATA ASC, L.CODIGO ASC`,
        { type: QueryTypes.SELECT, replacements: { extratoId } }
    );

    // Deduplica linhas bancárias brutas para evitar duplicidades provenientes de importações parciais ou repetidas
    const seenLinhaIds = new Set();
    const seenFitids = new Set();
    const seenLinhaSigs = new Set();
    const linhasUnicas = [];

    for (const l of linhas) {
        const idKey = l.CODIGO ? String(l.CODIGO) : null;
        const fitidKey = l.ID_REGISTRO ? String(l.ID_REGISTRO).trim() : null;
        const valorFmt = parseFloat(l.VALOR || 0).toFixed(2);
        const descFmt = (l.DESCRICAO || '').trim().replace(/\s+/g, ' ').toUpperCase();
        const docFmt = (l.NUMERO_DOCUMENTO || '').trim().toUpperCase();
        const sigKey = `${l.DATA}|${valorFmt}|${l.TIPO}|${descFmt}|${docFmt}`;

        if (idKey && seenLinhaIds.has(idKey)) continue;
        if (fitidKey && seenFitids.has(fitidKey)) continue;
        if (docFmt && seenLinhaSigs.has(sigKey)) continue;

        if (idKey) seenLinhaIds.add(idKey);
        if (fitidKey) seenFitids.add(fitidKey);
        if (docFmt) seenLinhaSigs.add(sigKey);

        linhasUnicas.push(l);
    }

    const contaMovimento = {
        CODIGO: extrato.CT_MOVTO_ID,
        NOME: extrato.CONTA_NOME
    };

    const comparacao = await executarComparacaoTitulos(
        extratoId,
        linhasUnicas.map(l => ({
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
            CNPJ_CPF: l.CNPJ_CPF,
            PAGAR_ID: l.PAGAR_ID || 0,
            CONCILIADO: l.CONCILIADO || 'N',
            MV_CONTA_ID: l.MV_CONTA_ID || null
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
 * Lista os extratos OFX já importados com totais de lançamentos e progresso de conciliação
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
            DATE_FORMAT(T.DATA_IMPORTACAO, '%d/%m/%Y %H:%i') AS DATA_IMPORTACAO_FMT,
            DATE_FORMAT(T.DATA_INICIO, '%d/%m/%Y') AS DATA_INICIO_FMT,
            DATE_FORMAT(T.DATA_FINAL, '%d/%m/%Y') AS DATA_FINAL_FMT,
            CAST(T.VALOR_TOTAL_C_ARQUIVO AS DECIMAL(18,2)) AS VALOR_TOTAL_C_ARQUIVO,
            CAST(T.VALOR_TOTAL_D_ARQUIVO AS DECIMAL(18,2)) AS VALOR_TOTAL_D_ARQUIVO,
            CM.NOME AS CONTA_NOME,
            (SELECT COUNT(*) FROM ${schemas.publico}.cad_extratobanco_linhas L WHERE L.CAD_EXTRATOBANCO_ID = T.CODIGO) AS TOTAL_LINHAS,
            (SELECT COUNT(*) FROM ${schemas.publico}.cad_extratobanco_linhas L WHERE L.CAD_EXTRATOBANCO_ID = T.CODIGO AND L.CONCILIADO = 'S') AS LINHAS_CONCILIADAS
        FROM ${schemas.publico}.cad_extratobanco_tabela T
        LEFT JOIN ${schemas.financeiro}.ct_mvto CM ON CM.CODIGO = T.CT_MOVTO_ID
        ORDER BY T.CODIGO DESC
        LIMIT 50
    `, { type: QueryTypes.SELECT });
}

/**
 * Busca títulos abertos (a pagar ou a receber) para vinculação manual ou múltipla
 */
async function buscarTitulosAbertos({ tipo = "pagar", busca = "", dtInicio, dtFim, limit = 500 }) {
    const schemas = getSchemas();
    const isPagar = tipo === "pagar" || tipo === "D" || tipo === "P";
    const limiteNum = Math.min(Math.max(parseInt(limit, 10) || 500, 1), 1000);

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
        replacements.dtInicio = String(dtInicio).substring(0, 10);
        replacements.dtFim = String(dtFim).substring(0, 10);
        filtroData = isPagar ? `AND DATE(CP.VENCIMENTO) BETWEEN :dtInicio AND :dtFim` : `AND DATE(CR.VENCIMENTO) BETWEEN :dtInicio AND :dtFim`;
    } else if (dtInicio) {
        replacements.dtInicio = String(dtInicio).substring(0, 10);
        filtroData = isPagar ? `AND DATE(CP.VENCIMENTO) >= :dtInicio` : `AND DATE(CR.VENCIMENTO) >= :dtInicio`;
    } else if (dtFim) {
        replacements.dtFim = String(dtFim).substring(0, 10);
        filtroData = isPagar ? `AND DATE(CP.VENCIMENTO) <= :dtFim` : `AND DATE(CR.VENCIMENTO) <= :dtFim`;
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
                DATE_FORMAT(CP.DATA_PGTO, '%Y-%m-%d') AS DATA_PGTO,
                (CASE WHEN (CP.VALOR_PAGO > 0 OR (CP.DATA_PGTO IS NOT NULL AND CP.DATA_PGTO NOT IN ('0000-00-00', '1899-12-30') AND CP.DATA_PGTO > '1900-01-01')) THEN 1 ELSE 0 END) AS IS_BAIXADO,
                (CASE WHEN EXISTS (
                    SELECT 1 FROM ${schemas.financeiro}.contas_mvtos CTM 
                    INNER JOIN ${schemas.financeiro}.mv_conta MC ON MC.CODIGO = CTM.MVTO_CONTA 
                    WHERE CTM.CT_PAGAR_RECEB = CP.CODIGO AND CTM.PAGAR_RECEB = 'P' 
                      AND MC.CONCILIADO = 'S'
                ) THEN 1 ELSE 0 END) AS IS_CONCILIADO,
                CONVERT(CP.HISTORICO USING utf8) AS HISTORICO,
                COALESCE(CF.RAZAO_SOCIAL, CF.NOME_FANTASIA, 'Fornecedor Diversos') AS PESSOA,
                NULL AS NUM_BLOQUETO,
                'pagar' AS TIPO_TITULO
            FROM ${schemas.financeiro}.ct_pagar CP
            LEFT JOIN ${schemas.publico}.cad_forn CF ON CF.CODIGO = CP.FORNECEDOR
            WHERE (CP.VALOR_PAGO IS NULL OR CP.VALOR_PAGO = 0)
              ${filtroBusca}
              ${filtroData}
            ORDER BY CP.VENCIMENTO ASC, CP.CODIGO ASC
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
                DATE_FORMAT(CR.DATA_PGTO, '%Y-%m-%d') AS DATA_PGTO,
                (CASE WHEN (CR.VALOR_PAGO > 0 OR (CR.DATA_PGTO IS NOT NULL AND CR.DATA_PGTO NOT IN ('0000-00-00', '1899-12-30') AND CR.DATA_PGTO > '1900-01-01')) THEN 1 ELSE 0 END) AS IS_BAIXADO,
                (CASE WHEN EXISTS (
                    SELECT 1 FROM ${schemas.financeiro}.contas_mvtos CTM 
                    INNER JOIN ${schemas.financeiro}.mv_conta MC ON MC.CODIGO = CTM.MVTO_CONTA 
                    WHERE CTM.CT_PAGAR_RECEB = CR.CODIGO AND CTM.PAGAR_RECEB = 'R' 
                      AND MC.CONCILIADO = 'S'
                ) THEN 1 ELSE 0 END) AS IS_CONCILIADO,
                CONVERT(CR.HISTORICO USING utf8) AS HISTORICO,
                COALESCE(CC.NOME, 'Cliente Diversos') AS PESSOA,
                CR.NUM_BLOQUETO,
                'receber' AS TIPO_TITULO
            FROM ${schemas.financeiro}.ct_receb CR
            LEFT JOIN ${schemas.publico}.cad_clie CC ON CC.CODIGO = CR.CLIENTE
            WHERE (CR.VALOR_PAGO IS NULL OR CR.VALOR_PAGO = 0)
              ${filtroBusca}
              ${filtroData}
            ORDER BY CR.VENCIMENTO ASC, CR.CODIGO ASC
            LIMIT :limiteNum
        `, {
            type: QueryTypes.SELECT,
            replacements
        });
    }
}

const DATAS_VAZIAS = ['0000-00-00', '1899-12-30'];

function dataValida(data) {
    const texto = data instanceof Date ? data.toISOString().substring(0, 10) : String(data || '').substring(0, 10);
    return texto && !DATAS_VAZIAS.includes(texto) && texto > '1900-01-01' ? texto : '';
}

function dataBr(iso) {
    return String(iso || '').substring(0, 10).split('-').reverse().join('/');
}

function moeda(valor) {
    return (parseFloat(valor) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Auditoria (xlog.log_alteracao): rótulos como aparecem nas telas
const LOG_TITULO = {
    rotulos: { data_pgto: 'Data do pagamento', valor_pago: 'Valor pago', desconto: 'Desconto', juros: 'Juros', valor_multa: 'Multa' },
};

// Ajuste de juros/desconto/multa feito na tela da conciliação ("Ajustar"): valores não negativos com 2 casas
function normalizarAjuste(ajuste) {
    if (!ajuste || typeof ajuste !== 'object') return null;
    const valor = (v) => Math.max(0, Math.round((parseFloat(v) || 0) * 100) / 100);
    const normal = { desconto: valor(ajuste.desconto), juros: valor(ajuste.juros), multa: valor(ajuste.multa) };
    return (normal.desconto || normal.juros || normal.multa) ? normal : null;
}
const LOG_MV_CONTA = {
    tabela: 'mv_conta',
    entidade: 'Lançamento de conta',
    rotulos: {
        conta: 'Conta', data_mvto: 'Data do lançamento', credito_debito: 'Entrada/saída', valor: 'Valor', historico: 'Histórico',
        plano_financeiro: 'Plano financeiro', conciliado: 'Conciliado', data_conciliacao: 'Data da conciliação', titulo: 'Título vinculado',
    },
};
const LOG_LINHA_EXTRATO = {
    tabela: 'cad_extratobanco_linhas',
    entidade: 'Linha do extrato bancário',
    rotulos: { conciliado: 'Conciliado', titulo: 'Título vinculado', lancamento: 'Lançamento de conta' },
};

function tipoDoTitulo(tipoTitulo) {
    const isReceber = (tipoTitulo === 'receber' || tipoTitulo === 'C' || tipoTitulo === 'R');
    return { isReceber, pagarReceb: isReceber ? 'R' : 'P', nome: isReceber ? 'a receber' : 'a pagar' };
}

/**
 * Situação do título antes da baixa: dados do documento, se já está baixado (valor pago ou data de
 * pagamento preenchidos) e o lançamento de conta (mv_conta) já vinculado, se houver.
 */
async function situacaoTitulo(titleId, tipoTitulo, schemas) {
    const { isReceber, pagarReceb } = tipoDoTitulo(tipoTitulo);
    const tabelaTitulo = isReceber ? `${schemas.financeiro}.ct_receb` : `${schemas.financeiro}.ct_pagar`;
    const [doc] = await db_financeiro.query(`
        SELECT CODIGO, DOCUMENTO, VALOR, VALOR_PAGO, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS DATA_PGTO,
               DESCONTO, JUROS, VALOR_MULTA,
               CENTRO_CUSTO, DEPART, ID_PROJETO, ID_ATIVIDADE, COMPETENCIA, CONVERT(HISTORICO USING utf8) AS HISTORICO
          FROM ${tabelaTitulo}
         WHERE CODIGO = :titleId
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { titleId } });

    const [mvto] = await db_financeiro.query(`
        SELECT CTM.CODIGO AS CTM_CODIGO, CTM.MVTO_CONTA, MC.CODIGO AS MC_CODIGO, MC.CONCILIADO,
               DATE_FORMAT(MC.DATA_CONCILIACAO, '%Y-%m-%d') AS DATA_CONCILIACAO
          FROM ${schemas.financeiro}.contas_mvtos CTM
         INNER JOIN ${schemas.financeiro}.mv_conta MC ON MC.CODIGO = CTM.MVTO_CONTA
         WHERE CTM.CT_PAGAR_RECEB = :titleId AND CTM.PAGAR_RECEB = :pagarReceb
         LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { titleId, pagarReceb } });

    const baixado = Boolean(doc && ((parseFloat(doc.VALOR_PAGO) || 0) > 0 || dataValida(doc.DATA_PGTO)));
    const mvConciliado = Boolean(mvto && mvto.CONCILIADO === 'S' && dataValida(mvto.DATA_CONCILIACAO));
    return { doc, mvto: mvto && mvto.MVTO_CONTA ? mvto : null, baixado, mvConciliado, tabelaTitulo };
}

/**
 * Motivo que impede baixar/conciliar o título pela conciliação do extrato, ou '' quando pode seguir.
 * Título já baixado só é aceito quando já tem o lançamento de conta (baixa feita no SAX): nesse caso
 * apenas o lançamento é conciliado e a baixa existente não é alterada.
 */
function motivoRecusaTitulo(titleId, tipoTitulo, situacao) {
    const { nome } = tipoDoTitulo(tipoTitulo);
    const ident = `Título ${nome} ${titleId}${situacao.doc && situacao.doc.DOCUMENTO ? ` (doc. ${situacao.doc.DOCUMENTO})` : ''}`;
    if (!situacao.doc) return `${ident} não encontrado.`;
    if (situacao.mvConciliado) return `${ident} já está baixado e conciliado em ${dataBr(situacao.mvto.DATA_CONCILIACAO)}.`;
    if (situacao.baixado && !situacao.mvto) {
        const pago = dataValida(situacao.doc.DATA_PGTO) ? ` em ${dataBr(situacao.doc.DATA_PGTO)}` : '';
        return `${ident} já está baixado${pago} (valor pago R$ ${moeda(situacao.doc.VALOR_PAGO)}), sem lançamento em conta para conciliar.`;
    }
    return '';
}

async function conciliarEBaixarTitulo({
    titleId,
    tipoTitulo,
    valorExtrato,
    dataMvto,
    dataConciliacao,
    contaId,
    historicoExtrato,
    schemas,
    req,
    ajuste
}) {
    if (!titleId) return null;
    const ajusteTitulo = normalizarAjuste(ajuste);
    const { isReceber, pagarReceb } = tipoDoTitulo(tipoTitulo);
    const dataFmt = (dataConciliacao && dataConciliacao.length === 10) ? dataConciliacao : new Date().toISOString().substring(0, 10);
    const dataMvtoFmt = (dataMvto && dataMvto.length === 10) ? dataMvto : dataFmt;

    // Nunca sobrescreve uma baixa existente (a validação do lote já recusou com 409; aqui é a última proteção)
    const situacao = await situacaoTitulo(titleId, tipoTitulo, schemas);
    const recusa = motivoRecusaTitulo(titleId, tipoTitulo, situacao);
    if (recusa) {
        const erro = new Error(recusa);
        erro.codigo = 'TITULO_JA_BAIXADO';
        throw erro;
    }
    const { doc, tabelaTitulo } = situacao;
    const docNumero = doc.DOCUMENTO || `#${titleId}`;
    const descricaoTitulo = `título ${isReceber ? 'a receber' : 'a pagar'} ${titleId} (doc. ${docNumero})`;
    const logTitulo = { ...LOG_TITULO, tabela: isReceber ? 'ct_receb' : 'ct_pagar', entidade: isReceber ? 'Conta a receber' : 'Conta a pagar' };

    let mvContaId = null;

    if (situacao.mvto) {
        // 1. Já existe lançamento de conta (baixa feita no SAX): só concilia o lançamento
        mvContaId = situacao.mvto.MVTO_CONTA;
        await db_financeiro.query(`
            UPDATE ${schemas.financeiro}.mv_conta
            SET CONCILIADO = 'S',
                DATA_CONCILIACAO = :dataFmt
            WHERE CODIGO = :mvContaId
        `, {
            type: QueryTypes.UPDATE,
            replacements: { mvContaId, dataFmt }
        });
        if (req) {
            await auditoria.registrar(req, {
                ...LOG_MV_CONTA, registroId: mvContaId, acao: 'A',
                antes: { conciliado: 'N', data_conciliacao: '' }, depois: { conciliado: 'S', data_conciliacao: dataFmt },
                descricao: `conciliação pelo extrato bancário do ${descricaoTitulo}`,
            });
        }
    } else {
        // 2. Sem lançamento de conta: cria o lançamento já conciliado e vincula ao título
        const valorTitulo = parseFloat(doc.VALOR) || 0;
        const valorPagoFinal = (valorExtrato !== undefined && valorExtrato !== null && !isNaN(parseFloat(valorExtrato)))
            ? Math.abs(parseFloat(valorExtrato))
            : Math.abs(valorTitulo);

        let historicoFinal = '';
        if (doc.HISTORICO && doc.HISTORICO.trim()) {
            historicoFinal = doc.HISTORICO.trim();
        } else if (historicoExtrato && historicoExtrato.trim()) {
            historicoFinal = `${isReceber ? 'Baixa Recebimento' : 'Baixa Pagamento'} - ${historicoExtrato.trim()} (Doc: ${docNumero})`;
        } else {
            historicoFinal = `Baixa do ${isReceber ? 'Recebimento' : 'Pagamento'} - Documento: ${docNumero}; Valor ${valorPagoFinal.toFixed(2)}`;
        }
        if (historicoFinal.length > 250) {
            historicoFinal = historicoFinal.substring(0, 250);
        }

        const creditoDebito = isReceber ? 'C' : 'D';

        const [novoMvId] = await db_financeiro.query(`
            INSERT INTO ${schemas.financeiro}.mv_conta
            (CONTA, DATA_MVTO, CREDITO_DEBITO, VALOR, HISTORICO, CENTRO_CUSTO, CONCILIADO, DATA_CONCILIACAO, ID_PROJETO, SINCRONIZADO, ID_ATIVIDADE, LIG_ID_CENTROCUSTO, LANCAMENTO_DIRETO, COMPETENCIA, DEPART)
            VALUES
            (:contaId, :dataMvto, :creditoDebito, :valor, :historico, :centroCusto, 'S', :dataConciliacao, :idProjeto, 0, :idAtividade, 0, 'N', :competencia, :depart)
        `, {
            type: QueryTypes.INSERT,
            replacements: {
                contaId: contaId || 0,
                dataMvto: dataMvtoFmt,
                creditoDebito,
                valor: valorPagoFinal.toFixed(2),
                historico: historicoFinal,
                centroCusto: doc.CENTRO_CUSTO || 0,
                dataConciliacao: dataFmt,
                idProjeto: doc.ID_PROJETO || null,
                idAtividade: doc.ID_ATIVIDADE || null,
                competencia: doc.COMPETENCIA || '',
                depart: doc.DEPART || 0
            }
        });

        mvContaId = novoMvId;

        await db_financeiro.query(`
            INSERT INTO ${schemas.financeiro}.contas_mvtos
            (CT_PAGAR_RECEB, MVTO_CONTA, PAGAR_RECEB, COD_BAIXA, SINCRONIZADO)
            VALUES
            (:titleId, :mvContaId, :pagarReceb, 0, 0)
        `, {
            type: QueryTypes.INSERT,
            replacements: {
                titleId,
                mvContaId,
                pagarReceb
            }
        });

        if (req) {
            await auditoria.registrar(req, {
                ...LOG_MV_CONTA, registroId: mvContaId, acao: 'I',
                depois: {
                    conta: contaId || '', data_mvto: dataMvtoFmt, credito_debito: creditoDebito === 'C' ? 'Entrada' : 'Saída',
                    valor: valorPagoFinal.toFixed(2), historico: historicoFinal, plano_financeiro: doc.CENTRO_CUSTO || '',
                    conciliado: 'S', data_conciliacao: dataFmt, titulo: `${isReceber ? 'A receber' : 'A pagar'} ${titleId} (doc. ${docNumero})`,
                },
                descricao: `baixa pelo extrato bancário do ${descricaoTitulo}`,
            });
        }
    }

    // 3. Baixa o título (data e valor pagos) só quando ainda está em aberto: baixa existente não é alterada
    if (!situacao.baixado) {
        const valorAtualizar = (valorExtrato !== undefined && valorExtrato !== null && !isNaN(parseFloat(valorExtrato)))
            ? Math.abs(parseFloat(valorExtrato))
            : Math.abs(parseFloat(doc.VALOR) || 0);

        // Juros/desconto/multa do ajuste da conciliação também ficam no título (antes só o valor pago era gravado)
        await db_financeiro.query(`
            UPDATE ${tabelaTitulo}
            SET DATA_PGTO = :dataPgto,
                VALOR_PAGO = :valorPago
                ${ajusteTitulo ? ', DESCONTO = :desconto, JUROS = :juros, VALOR_MULTA = :multa' : ''}
            WHERE CODIGO = :titleId
        `, {
            type: QueryTypes.UPDATE,
            replacements: {
                titleId,
                dataPgto: dataMvtoFmt,
                valorPago: valorAtualizar.toFixed(2),
                desconto: ajusteTitulo ? ajusteTitulo.desconto.toFixed(2) : 0,
                juros: ajusteTitulo ? ajusteTitulo.juros.toFixed(2) : 0,
                multa: ajusteTitulo ? ajusteTitulo.multa.toFixed(2) : 0,
            }
        });

        if (req) {
            const ajusteAntes = ajusteTitulo ? { desconto: doc.DESCONTO, juros: doc.JUROS, valor_multa: doc.VALOR_MULTA } : {};
            const ajusteDepois = ajusteTitulo ? { desconto: ajusteTitulo.desconto.toFixed(2), juros: ajusteTitulo.juros.toFixed(2), valor_multa: ajusteTitulo.multa.toFixed(2) } : {};
            await auditoria.registrar(req, {
                ...logTitulo, registroId: titleId, acao: 'A',
                antes: { data_pgto: dataValida(doc.DATA_PGTO), valor_pago: (parseFloat(doc.VALOR_PAGO) || 0) ? doc.VALOR_PAGO : '', ...ajusteAntes },
                depois: { data_pgto: dataMvtoFmt, valor_pago: valorAtualizar.toFixed(2), ...ajusteDepois },
                descricao: `baixa pela conciliação do extrato bancário (doc. ${docNumero})`,
            });
        }
    }

    return mvContaId;
}

/**
 * Antes de gravar o lote: títulos que seriam baixados por cima de uma baixa existente.
 * Segue a mesma regra do processamento (linhas já conciliadas no extrato e no financeiro são ignoradas).
 */
async function titulosRecusadosNoLote(itens, schemas) {
    const recusas = [];
    for (const item of itens) {
        if (!item || !item.bankId) continue;
        const [linha] = await db_publico.query(`
            SELECT CODIGO, CONCILIADO, PAGAR_ID, TIPO
            FROM ${schemas.publico}.cad_extratobanco_linhas
            WHERE CODIGO = :bankId
        `, { type: QueryTypes.SELECT, replacements: { bankId: item.bankId } });
        if (!linha) continue;

        const isCredito = (linha.TIPO || '').toUpperCase() === 'C';
        const titulos = (item.multi && Array.isArray(item.titleList) && item.titleList.length > 0)
            ? item.titleList.map((t) => ({ id: t.id || t.CODIGO, tipo: (t.type || t.tipo || t.TIPO_TITULO || (isCredito ? 'receber' : 'pagar')).toLowerCase() }))
            : [{ id: item.titleId || linha.PAGAR_ID, tipo: (item.tipoTitulo || '').toLowerCase() || (isCredito ? 'receber' : 'pagar') }];

        for (const t of titulos) {
            if (!t.id || Number(t.id) <= 0) continue;
            const situacao = await situacaoTitulo(t.id, t.tipo, schemas);
            // Linha já conciliada cujo título também já está conciliado: o processamento ignora (preserva)
            if (linha.CONCILIADO === 'S' && situacao.mvConciliado) continue;
            const motivo = motivoRecusaTitulo(t.id, t.tipo, situacao);
            if (motivo) recusas.push({ bankId: item.bankId, titulo: t.id, tipo: t.tipo, motivo });
        }
    }
    return recusas;
}

/**
 * Tipos de título ('pagar' / 'receber') que o lote vai baixar: títulos ainda em aberto. O controller confere
 * a permissão de baixa de cada tipo antes de gravar (título já baixado no SAX só tem o lançamento conciliado).
 */
async function tiposTitulosParaBaixar(itens) {
    const schemas = getSchemas();
    const tipos = new Set();
    for (const item of itens || []) {
        if (!item || !item.bankId) continue;
        const [linha] = await db_publico.query(`
            SELECT CONCILIADO, PAGAR_ID, TIPO
            FROM ${schemas.publico}.cad_extratobanco_linhas
            WHERE CODIGO = :bankId
        `, { type: QueryTypes.SELECT, replacements: { bankId: item.bankId } });
        if (!linha) continue;

        const isCredito = (linha.TIPO || '').toUpperCase() === 'C';
        const titulos = (item.multi && Array.isArray(item.titleList) && item.titleList.length > 0)
            ? item.titleList.map((t) => ({ id: t.id || t.CODIGO, tipo: (t.type || t.tipo || t.TIPO_TITULO || (isCredito ? 'receber' : 'pagar')).toLowerCase() }))
            : [{ id: item.titleId || linha.PAGAR_ID, tipo: (item.tipoTitulo || '').toLowerCase() || (isCredito ? 'receber' : 'pagar') }];
        for (const t of titulos) {
            if (!t.id || Number(t.id) <= 0) continue;
            const situacao = await situacaoTitulo(t.id, t.tipo, schemas);
            if (situacao.doc && !situacao.baixado) tipos.add(tipoDoTitulo(t.tipo).isReceber ? 'receber' : 'pagar');
        }
    }
    return [...tipos];
}

/**
 * Baixas feitas pela própria conciliação (contas_mvtos com COD_BAIXA = 0 — o SAX desktop sempre grava o
 * código da baixa) ligadas às linhas/títulos que serão desvinculados. São essas que o desvincular desfaz.
 */
async function baixasDaConciliacao(pares, schemas) {
    const encontradas = new Map();
    for (const par of pares) {
        const [linha] = par.bankId ? await db_publico.query(`
            SELECT MV_CONTA_ID, PAGAR_ID, TIPO FROM ${schemas.publico}.cad_extratobanco_linhas WHERE CODIGO = :bankId
        `, { type: QueryTypes.SELECT, replacements: { bankId: par.bankId } }) : [];
        const tituloId = Number(par.titleId || (linha && linha.PAGAR_ID)) || 0;
        const tipo = String(par.tipoTitulo || (linha && linha.TIPO === 'C' ? 'receber' : 'pagar')).toLowerCase();
        const mvContaId = Number(linha && linha.MV_CONTA_ID) || 0;
        if (!tituloId && !mvContaId) continue;

        const vinculos = await db_financeiro.query(`
            SELECT CODIGO, CT_PAGAR_RECEB, MVTO_CONTA, PAGAR_RECEB
              FROM ${schemas.financeiro}.contas_mvtos
             WHERE COD_BAIXA = 0
               AND (MVTO_CONTA = :mvContaId OR (CT_PAGAR_RECEB = :tituloId AND PAGAR_RECEB = :pagarReceb))
        `, { type: QueryTypes.SELECT, replacements: { mvContaId, tituloId, pagarReceb: tipoDoTitulo(tipo).pagarReceb } });
        vinculos.forEach((v) => encontradas.set(v.CODIGO, v));
    }
    return [...encontradas.values()];
}

/** Desfaz uma baixa feita pela conciliação: título volta a ficar em aberto e o lançamento de conta criado é excluído. */
async function desfazerBaixaDaConciliacao(vinculo, schemas, req) {
    const isReceber = vinculo.PAGAR_RECEB === 'R';
    const tabelaTitulo = `${schemas.financeiro}.${isReceber ? 'ct_receb' : 'ct_pagar'}`;
    const [doc] = await db_financeiro.query(`
        SELECT CODIGO, DOCUMENTO, VALOR_PAGO, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS DATA_PGTO FROM ${tabelaTitulo} WHERE CODIGO = :id
    `, { type: QueryTypes.SELECT, replacements: { id: vinculo.CT_PAGAR_RECEB } });
    const ident = `Título ${isReceber ? 'a receber' : 'a pagar'} ${vinculo.CT_PAGAR_RECEB}${doc && doc.DOCUMENTO ? ` (doc. ${doc.DOCUMENTO})` : ''}`;

    await db_financeiro.query(`DELETE FROM ${schemas.financeiro}.contas_mvtos WHERE CODIGO = :codigo`,
        { type: QueryTypes.DELETE, replacements: { codigo: vinculo.CODIGO } });

    let textoBaixa = '';
    if (doc && ((parseFloat(doc.VALOR_PAGO) || 0) > 0 || dataValida(doc.DATA_PGTO))) {
        await db_financeiro.query(`UPDATE ${tabelaTitulo} SET DATA_PGTO = '0000-00-00', VALOR_PAGO = 0 WHERE CODIGO = :id`,
            { type: QueryTypes.UPDATE, replacements: { id: vinculo.CT_PAGAR_RECEB } });
        textoBaixa = ` de R$ ${moeda(doc.VALOR_PAGO)}${dataValida(doc.DATA_PGTO) ? ` em ${dataBr(doc.DATA_PGTO)}` : ''}`;
        if (req) {
            await auditoria.registrar(req, {
                ...LOG_TITULO, tabela: isReceber ? 'ct_receb' : 'ct_pagar', entidade: isReceber ? 'Conta a receber' : 'Conta a pagar',
                registroId: vinculo.CT_PAGAR_RECEB, acao: 'A',
                antes: { data_pgto: dataValida(doc.DATA_PGTO), valor_pago: doc.VALOR_PAGO },
                depois: { data_pgto: '', valor_pago: '' },
                descricao: `baixa desfeita ao desvincular do extrato bancário (doc. ${doc.DOCUMENTO || vinculo.CT_PAGAR_RECEB})`,
            });
        }
    }

    // O lançamento de conta foi criado pela conciliação: sai junto, se nenhum outro título o usa
    const [{ outros }] = await db_financeiro.query(`
        SELECT COUNT(*) AS outros FROM ${schemas.financeiro}.contas_mvtos WHERE MVTO_CONTA = :mv
    `, { type: QueryTypes.SELECT, replacements: { mv: vinculo.MVTO_CONTA } });
    let textoLancamento = '';
    if (Number(outros) === 0) {
        const [mv] = await db_financeiro.query(`
            SELECT CODIGO, CONTA, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS DATA_MVTO, CREDITO_DEBITO, VALOR, HISTORICO, CONCILIADO,
                   DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS DATA_CONCILIACAO
              FROM ${schemas.financeiro}.mv_conta WHERE CODIGO = :mv
        `, { type: QueryTypes.SELECT, replacements: { mv: vinculo.MVTO_CONTA } });
        if (mv) {
            await db_financeiro.query(`DELETE FROM ${schemas.financeiro}.mv_conta WHERE CODIGO = :mv`,
                { type: QueryTypes.DELETE, replacements: { mv: vinculo.MVTO_CONTA } });
            textoLancamento = `; lançamento de conta ${mv.CODIGO} excluído`;
            if (req) {
                await auditoria.registrar(req, {
                    ...LOG_MV_CONTA, registroId: mv.CODIGO, acao: 'E',
                    antes: {
                        conta: mv.CONTA, data_mvto: dataValida(mv.DATA_MVTO), credito_debito: mv.CREDITO_DEBITO === 'C' ? 'Entrada' : 'Saída',
                        valor: mv.VALOR, historico: mv.HISTORICO, conciliado: mv.CONCILIADO, data_conciliacao: dataValida(mv.DATA_CONCILIACAO),
                    },
                    descricao: `baixa desfeita ao desvincular do extrato bancário: ${ident}`,
                });
            }
        }
    }
    return `${ident}: baixa${textoBaixa} desfeita, o título voltou a ficar em aberto${textoLancamento}.`;
}

/**
 * Concilia em lote os lançamentos do extrato OFX informados.
 * Ignora e protege documentos que já estão previamente conciliados.
 */
async function conciliarLoteOfx({ extratoId, itens, dataConciliacao, userId, req }) {
    const schemas = getSchemas();
    const dataFmt = (dataConciliacao && dataConciliacao.length === 10) ? dataConciliacao : new Date().toISOString().substring(0, 10);

    // Título já baixado ou conciliado: recusa o lote inteiro antes de gravar (a API responde 409)
    const recusas = await titulosRecusadosNoLote(itens, schemas);
    if (recusas.length) {
        const erro = new Error(`Nada foi conciliado. ${recusas.length === 1 ? 'Um título já está baixado' : `${recusas.length} títulos já estão baixados`} e a baixa não pode ser sobrescrita; desfaça o vínculo desses lançamentos ou confira a baixa no contas ${recusas.length === 1 ? (recusas[0].tipo === 'receber' ? 'a receber' : 'a pagar') : 'a pagar/receber'}: ${recusas.map((r) => r.motivo).join(' ')}`);
        erro.codigo = 'TITULO_JA_BAIXADO';
        erro.titulos = recusas;
        throw erro;
    }

    let conciliados = 0;
    let ignoradosJaConciliados = 0;
    let erros = [];

    // Obter a conta bancária vinculada ao extrato
    let contaId = null;
    if (extratoId) {
        const [extratoInfo] = await db_publico.query(`
            SELECT CT_MOVTO_ID 
            FROM ${schemas.publico}.cad_extratobanco_tabela 
            WHERE CODIGO = :extratoId
        `, {
            type: QueryTypes.SELECT,
            replacements: { extratoId }
        });
        if (extratoInfo && extratoInfo.CT_MOVTO_ID) {
            contaId = extratoInfo.CT_MOVTO_ID;
        }
    }

    if (!contaId) {
        const [contaFallback] = await db_financeiro.query(`
            SELECT CODIGO FROM ${schemas.financeiro}.ct_mvto 
            WHERE ATIVA = 'S' AND TIPO_CONTA = 'B' 
            ORDER BY CODIGO ASC LIMIT 1
        `, { type: QueryTypes.SELECT });
        if (contaFallback) {
            contaId = contaFallback.CODIGO;
        }
    }

    for (const item of itens) {
        try {
            const bankId = item.bankId;
            if (!bankId) continue;

            // 1. Verificar se a linha do extrato bancário existe
            const [linha] = await db_publico.query(`
                SELECT CODIGO, CONCILIADO, MV_CONTA_ID, PAGAR_ID, TIPO, DATA, VALOR, DESCRICAO, NUMERO_DOCUMENTO 
                FROM ${schemas.publico}.cad_extratobanco_linhas 
                WHERE CODIGO = :bankId
            `, {
                type: QueryTypes.SELECT,
                replacements: { bankId }
            });

            if (!linha) {
                continue;
            }

            const titleId = item.titleId || linha.PAGAR_ID;
            const tipoTitulo = (item.tipoTitulo || '').toLowerCase();
            const isCreditoExtrato = (linha.TIPO || '').toUpperCase() === 'C';
            const tipoFinal = tipoTitulo || (isCreditoExtrato ? 'receber' : 'pagar');

            // 2. Se a linha já estiver marcada como conciliada E o financeiro já tiver mv_conta conciliada, ignorar
            if (linha.CONCILIADO === 'S') {
                let jaConciliadoFinanceiro = false;
                if (titleId) {
                    const pagarReceb = (tipoFinal === 'receber' ? 'R' : 'P');
                    const [checkMv] = await db_financeiro.query(`
                        SELECT 1 FROM ${schemas.financeiro}.contas_mvtos CTM 
                        INNER JOIN ${schemas.financeiro}.mv_conta MC ON MC.CODIGO = CTM.MVTO_CONTA 
                        WHERE CTM.CT_PAGAR_RECEB = :titleId AND CTM.PAGAR_RECEB = :pagarReceb AND MC.CONCILIADO = 'S'
                        LIMIT 1
                    `, {
                        type: QueryTypes.SELECT,
                        replacements: { titleId, pagarReceb }
                    });
                    if (checkMv) jaConciliadoFinanceiro = true;
                }

                if (jaConciliadoFinanceiro) {
                    ignoradosJaConciliados++;
                    continue;
                }
            }

            // Validação estrita: crédito só concilia com receber, débito só concilia com pagar
            if (tipoTitulo) {
                if (isCreditoExtrato && tipoTitulo === 'pagar') {
                    erros.push(`Lançamento #${bankId} é de recebimento (crédito) e não pode ser vinculado a contas a pagar.`);
                    continue;
                }
                if (!isCreditoExtrato && tipoTitulo === 'receber') {
                    erros.push(`Lançamento #${bankId} é de pagamento (débito) e não pode ser vinculado a contas a receber.`);
                    continue;
                }
            }

            if (item.multi && Array.isArray(item.titleList)) {
                const temIncompativel = item.titleList.some(t => {
                    const tTipo = (t.type || t.TIPO_TITULO || '').toLowerCase();
                    return (isCreditoExtrato && tTipo === 'pagar') || (!isCreditoExtrato && tTipo === 'receber');
                });
                if (temIncompativel) {
                    erros.push(`Lançamento #${bankId} possui títulos múltiplos com tipo incompatível com o extrato.`);
                    continue;
                }
            }

            let lastMvContaId = linha.MV_CONTA_ID || null;

            // 3. Processar títulos (múltiplo ou individual) com criação/atualização de mv_conta, contas_mvtos e baixa
            if (item.multi && Array.isArray(item.titleList) && item.titleList.length > 0) {
                for (const subTitle of item.titleList) {
                    const subId = subTitle.id || subTitle.CODIGO;
                    const subTipo = (subTitle.type || subTitle.tipo || subTitle.TIPO_TITULO || (isCreditoExtrato ? 'receber' : 'pagar')).toLowerCase();
                    const subValor = subTitle.amount || subTitle.VALOR || subTitle.valor;
                    if (subId) {
                        const subMvId = await conciliarEBaixarTitulo({
                            titleId: subId,
                            tipoTitulo: subTipo,
                            valorExtrato: subValor,
                            dataMvto: linha.DATA,
                            dataConciliacao: dataFmt,
                            contaId,
                            historicoExtrato: linha.DESCRICAO,
                            schemas,
                            req,
                            ajuste: subTitle.ajuste
                        });
                        if (subMvId) lastMvContaId = subMvId;
                    }
                }
            } else if (titleId) {
                const mvId = await conciliarEBaixarTitulo({
                    titleId,
                    tipoTitulo: tipoFinal,
                    valorExtrato: Math.abs(parseFloat(linha.VALOR || item.amount || 0)),
                    dataMvto: linha.DATA,
                    dataConciliacao: dataFmt,
                    contaId,
                    historicoExtrato: linha.DESCRICAO,
                    schemas,
                    req,
                    ajuste: item.ajuste
                });
                if (mvId) lastMvContaId = mvId;
            }

            // 4. Marcar a linha do extrato como conciliada e vincular IDs
            await db_publico.query(`
                UPDATE ${schemas.publico}.cad_extratobanco_linhas 
                SET CONCILIADO = 'S',
                    PAGAR_ID = COALESCE(:titleId, PAGAR_ID),
                    MV_CONTA_ID = COALESCE(:mvContaId, MV_CONTA_ID)
                WHERE CODIGO = :bankId
            `, {
                type: QueryTypes.UPDATE,
                replacements: {
                    bankId,
                    titleId: titleId || null,
                    mvContaId: lastMvContaId || null
                }
            });

            if (req) {
                const semTitulo = !titleId && !(item.multi && Array.isArray(item.titleList) && item.titleList.length);
                await auditoria.registrar(req, {
                    ...LOG_LINHA_EXTRATO, registroId: bankId, acao: 'A',
                    antes: { conciliado: linha.CONCILIADO === 'S' ? 'S' : 'N', titulo: Number(linha.PAGAR_ID) > 0 ? linha.PAGAR_ID : '', lancamento: linha.MV_CONTA_ID || '' },
                    depois: { conciliado: 'S', titulo: titleId || (Number(linha.PAGAR_ID) > 0 ? linha.PAGAR_ID : ''), lancamento: lastMvContaId || '' },
                    descricao: `${semTitulo ? 'conciliada como lançamento direto, sem título' : 'conciliada'}: ${String(linha.DESCRICAO || '').trim()} R$ ${moeda(Math.abs(parseFloat(linha.VALOR) || 0))} em ${dataBr(dataValida(linha.DATA))}`,
                });
            }

            // Se o usuário vinculou e conciliou, remove eventual registro anterior de desvinculação
            if (titleId) {
                await db_publico.query(`
                    DELETE FROM ${schemas.publico}.cad_extratobanco_desvinculados 
                    WHERE (LINHA_ID = :bankId OR (ID_REGISTRO = :fitid AND :fitid IS NOT NULL)) 
                      AND TITULO_ID = :titleId
                `, {
                    type: QueryTypes.DELETE,
                    replacements: { bankId, fitid: linha.ID_REGISTRO || null, titleId }
                }).catch(() => {});
            }

            conciliados++;
        } catch (err) {
            console.error(`Erro ao conciliar item ${item.bankId}:`, err);
            erros.push(err.codigo === 'TITULO_JA_BAIXADO' ? err.message : { bankId: item.bankId, error: err.message });
        }
    }

    // 5. Verificar se todas as linhas do extrato foram conciliadas
    if (extratoId) {
        try {
            const [checkExtrato] = await db_publico.query(`
                SELECT COUNT(*) as pendentes 
                FROM ${schemas.publico}.cad_extratobanco_linhas 
                WHERE CAD_EXTRATOBANCO_ID = :extratoId AND (CONCILIADO != 'S' OR CONCILIADO IS NULL)
            `, {
                type: QueryTypes.SELECT,
                replacements: { extratoId }
            });

            if (checkExtrato && Number(checkExtrato.pendentes) === 0) {
                await db_publico.query(`
                    UPDATE ${schemas.publico}.cad_extratobanco_tabela 
                    SET CONCILIADO = 'S' 
                    WHERE CODIGO = :extratoId
                `, {
                    type: QueryTypes.UPDATE,
                    replacements: { extratoId }
                });
            }
        } catch (errCheck) {
            console.warn('Erro ao atualizar status global do extrato:', errCheck);
        }
    }

    return {
        conciliados,
        ignoradosJaConciliados,
        totalProcessado: itens.length,
        erros: erros.length > 0 ? erros : undefined,
        message: `${conciliados} lançamento(s) conciliado(s) com sucesso.${ignoradosJaConciliados > 0 ? ` ${ignoradosJaConciliados} já estavam conciliados e foram preservados.` : ''}`
    };
}

/**
 * Registra a desvinculação permanente entre um ou mais lançamentos do extrato OFX e títulos do sistema.
 * Impede que a rotina de cruzamento volte a ligar os mesmos registros automaticamente.
 */
async function desvincularOfx({ extratoId, bankId, idRegistro, titleId, tipoTitulo, titleList, bankList, itens, req }) {
    const schemas = getSchemas();

    await db_publico.query(`
        CREATE TABLE IF NOT EXISTS ${schemas.publico}.cad_extratobanco_desvinculados (
            CODIGO INT AUTO_INCREMENT PRIMARY KEY,
            CAD_EXTRATOBANCO_ID INT NULL,
            LINHA_ID INT NULL,
            ID_REGISTRO VARCHAR(100) NULL,
            TITULO_ID INT NOT NULL,
            TIPO_TITULO VARCHAR(20) NOT NULL,
            DATA_DESVINCULO DATETIME DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_linha_titulo (LINHA_ID, TITULO_ID, TIPO_TITULO),
            INDEX idx_fitid_titulo (ID_REGISTRO, TITULO_ID, TIPO_TITULO)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3;
    `);

    const pares = [];

    if (Array.isArray(itens) && itens.length > 0) {
        itens.forEach(it => {
            pares.push({
                extratoId: it.extratoId || extratoId,
                bankId: it.bankId,
                idRegistro: it.idRegistro,
                titleId: it.titleId,
                tipoTitulo: it.tipoTitulo
            });
        });
    } else if (Array.isArray(bankList) && bankList.length > 0) {
        bankList.forEach(b => {
            pares.push({
                extratoId,
                bankId: b.bankId,
                idRegistro: b.idRegistro,
                titleId,
                tipoTitulo
            });
        });
    } else if (Array.isArray(titleList) && titleList.length > 0) {
        titleList.forEach(t => {
            pares.push({
                extratoId,
                bankId,
                idRegistro,
                titleId: t.id || t.CODIGO,
                tipoTitulo: t.type || t.tipo || t.TIPO_TITULO || tipoTitulo
            });
        });
    } else if (bankId) {
        pares.push({
            extratoId,
            bankId,
            idRegistro,
            titleId,
            tipoTitulo
        });
    }

    // Baixas feitas pela conciliação são desfeitas junto; exigem a permissão de estorno do contas a pagar/receber
    const baixas = await baixasDaConciliacao(pares, schemas);
    if (req) {
        for (const pagarReceb of new Set(baixas.map((b) => b.PAGAR_RECEB))) {
            const [codigo, caminho] = pagarReceb === 'R'
                ? ['102.09', 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Estornar (102.09)']
                : ['115.08', 'Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Estornar (115.08)'];
            if (!await helper.verificarPermissao(codigo, req.userId)) {
                const erro = new Error(`Desvincular este lançamento desfaz a baixa do título ${pagarReceb === 'R' ? 'a receber' : 'a pagar'}, e você não tem permissão para estornar baixas.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${caminho}</small>`);
                erro.codigo = 'SEM_PERMISSAO';
                throw erro;
            }
        }
    }
    const baixasDesfeitas = [];
    for (const vinculo of baixas) {
        baixasDesfeitas.push(await desfazerBaixaDaConciliacao(vinculo, schemas, req));
    }

    let desvinculadosCount = 0;

    for (const par of pares) {
        let { bankId: bId, idRegistro: fitid, titleId: tId, tipoTitulo: tTipo, extratoId: extId } = par;

        // Se titleId não foi informado pelo frontend, tenta resgatar em cad_extratobanco_linhas
        if (!tId && bId) {
            const [linha] = await db_publico.query(`
                SELECT PAGAR_ID, ID_REGISTRO, CAD_EXTRATOBANCO_ID, TIPO 
                FROM ${schemas.publico}.cad_extratobanco_linhas 
                WHERE CODIGO = :bId
            `, {
                type: QueryTypes.SELECT,
                replacements: { bId }
            });

            if (linha && linha.PAGAR_ID && Number(linha.PAGAR_ID) > 0) {
                tId = linha.PAGAR_ID;
                if (!fitid) fitid = linha.ID_REGISTRO;
                if (!extId) extId = linha.CAD_EXTRATOBANCO_ID;
                if (!tTipo) tTipo = linha.TIPO === 'C' ? 'receber' : 'pagar';
            }
        }

        if (!fitid && bId) {
            const [linha] = await db_publico.query(`
                SELECT ID_REGISTRO, CAD_EXTRATOBANCO_ID, TIPO 
                FROM ${schemas.publico}.cad_extratobanco_linhas 
                WHERE CODIGO = :bId
            `, {
                type: QueryTypes.SELECT,
                replacements: { bId }
            });
            if (linha) {
                fitid = linha.ID_REGISTRO;
                if (!extId) extId = linha.CAD_EXTRATOBANCO_ID;
                if (!tTipo) tTipo = linha.TIPO === 'C' ? 'receber' : 'pagar';
            }
        }

        if (tId) {
            tTipo = (tTipo || 'receber').toLowerCase();

            const [existe] = await db_publico.query(`
                SELECT CODIGO 
                FROM ${schemas.publico}.cad_extratobanco_desvinculados 
                WHERE (LINHA_ID = :bId OR (ID_REGISTRO = :fitid AND :fitid IS NOT NULL)) 
                  AND TITULO_ID = :tId 
                  AND TIPO_TITULO = :tTipo
                LIMIT 1
            `, {
                type: QueryTypes.SELECT,
                replacements: { bId: bId || 0, fitid: fitid || null, tId, tTipo }
            });

            if (!existe) {
                await db_publico.query(`
                    INSERT INTO ${schemas.publico}.cad_extratobanco_desvinculados 
                    (CAD_EXTRATOBANCO_ID, LINHA_ID, ID_REGISTRO, TITULO_ID, TIPO_TITULO, DATA_DESVINCULO) 
                    VALUES (:extId, :bId, :fitid, :tId, :tTipo, NOW())
                `, {
                    type: QueryTypes.INSERT,
                    replacements: { extId: extId || null, bId: bId || null, fitid: fitid || null, tId, tTipo }
                });
            }
            desvinculadosCount++;
        }

        // Limpa o vínculo e status em cad_extratobanco_linhas
        if (bId) {
            const [linhaAtual] = await db_publico.query(`
                SELECT MV_CONTA_ID, PAGAR_ID, CONCILIADO, DESCRICAO, VALOR FROM ${schemas.publico}.cad_extratobanco_linhas WHERE CODIGO = :bId
            `, {
                type: QueryTypes.SELECT,
                replacements: { bId }
            });

            if (linhaAtual && linhaAtual.MV_CONTA_ID) {
                const [mvAntes] = await db_financeiro.query(`
                    SELECT CONCILIADO, DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS DATA_CONCILIACAO
                    FROM ${schemas.financeiro}.mv_conta WHERE CODIGO = :mvId
                `, { type: QueryTypes.SELECT, replacements: { mvId: linhaAtual.MV_CONTA_ID } }).catch(() => []);
                const desconciliou = await db_financeiro.query(`
                    UPDATE ${schemas.financeiro}.mv_conta 
                    SET CONCILIADO = 'N', DATA_CONCILIACAO = '0000-00-00' 
                    WHERE CODIGO = :mvId
                `, {
                    type: QueryTypes.UPDATE,
                    replacements: { mvId: linhaAtual.MV_CONTA_ID }
                }).then(() => true).catch(() => false);
                if (req && desconciliou && mvAntes && mvAntes.CONCILIADO === 'S') {
                    await auditoria.registrar(req, {
                        ...LOG_MV_CONTA, registroId: linhaAtual.MV_CONTA_ID, acao: 'A',
                        antes: { conciliado: 'S', data_conciliacao: dataValida(mvAntes.DATA_CONCILIACAO) }, depois: { conciliado: 'N', data_conciliacao: '' },
                        descricao: `desconciliação ao desvincular a linha ${bId} do extrato bancário`,
                    });
                }
            }

            await db_publico.query(`
                UPDATE ${schemas.publico}.cad_extratobanco_linhas 
                SET PAGAR_ID = 0,
                    CONCILIADO = 'N',
                    MV_CONTA_ID = NULL
                WHERE CODIGO = :bId
            `, {
                type: QueryTypes.UPDATE,
                replacements: { bId }
            });

            if (req && linhaAtual && (linhaAtual.CONCILIADO === 'S' || Number(linhaAtual.PAGAR_ID) > 0 || linhaAtual.MV_CONTA_ID)) {
                await auditoria.registrar(req, {
                    ...LOG_LINHA_EXTRATO, registroId: bId, acao: 'A',
                    antes: { conciliado: linhaAtual.CONCILIADO === 'S' ? 'S' : 'N', titulo: Number(linhaAtual.PAGAR_ID) > 0 ? linhaAtual.PAGAR_ID : '', lancamento: linhaAtual.MV_CONTA_ID || '' },
                    depois: { conciliado: 'N', titulo: '', lancamento: '' },
                    descricao: `desvinculada: ${String(linhaAtual.DESCRICAO || '').trim()} R$ ${moeda(Math.abs(parseFloat(linhaAtual.VALOR) || 0))}`,
                });
            }
        }
    }

    return {
        success: true,
        desvinculados: desvinculadosCount,
        baixasDesfeitas,
        message: baixasDesfeitas.length
            ? `Lançamento desvinculado. ${baixasDesfeitas.join(' ')}`
            : 'Lançamento desvinculado com sucesso e registrado para não vincular automaticamente.'
    };
}

module.exports = {
    parseOfx,
    garantirTiposETextos,
    buscarContaMovimento,
    importarECompararOfx,
    obterExtratoEComparar,
    listarExtratosOfx,
    buscarTitulosAbertos,
    conciliarLoteOfx,
    tiposTitulosParaBaixar,
    desvincularOfx
};
