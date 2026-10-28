const Op = require("sequelize").Op;
const contasMovimento = require("../../models/financeiro/contas_movimento");
const mvConta = require("../../models/financeiro/mv_conta");
const helper = require("../../utils/helper.util");
const Filial = require("../../models/parametro/empresa");
const Banco = require("../../models/financeiro/banco");
const { Sequelize } = require("sequelize");
const auditoria = require("../../utils/auditoria");

// Permissões (Parâmetros > Colaboradores > Permissões de Acesso > Aba Financeiro > Cadastros > 122 - Contas movimento).
// Habilitar o Open Finance usa a mesma permissão de Alterar.
const PERMISSAO_NOVO = "122.02";
const PERMISSAO_ALTERAR = "122.03";
const PERMISSAO_EXCLUIR = "122.04";
const CAMINHO_PERMISSAO = "Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 122 - Contas movimento";

function semPermissao(res, acao, funcao) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`,
    });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
    tabela: "ct_mvto",
    entidade: "Conta movimento",
    rotulos: {
        filial: "Empresa", nome: "Descrição", banco: "Banco", agencia: "Agência", conta: "Conta", titular: "Titular",
        tipo_conta: "Tipo de conta", id_interna: "ID interna", ativa: "Situação", impressora: "Impressora",
        sexto_oitavo: "Espaçamento 1/6 ou 1/8", condensado: "Condensado", negrito: "Negrito",
        open_finance: "Open Finance", openfinance_id: "ID Open Finance",
    },
    // Saldos são recalculados pelos movimentos; o hash é técnico
    ignorar: ["saldo_sistema", "saldo_conciliado", "openfinance_hash"],
};
const paraLog = (c) => {
    if (!c) return c;
    const dados = { ...(typeof c.get === "function" ? c.get({ plain: true }) : c) };
    // Open Finance é booleano no model: no log aparece como Sim/Não (e "Não" não conta na inclusão)
    if (typeof dados.open_finance === "boolean") dados.open_finance = dados.open_finance ? "S" : "N";
    return dados;
};

// Campos que a tela grava. Saldos, impressão e Open Finance não vêm do formulário: na inclusão valem
// os padrões do banco (os mesmos do SAX desktop) e na alteração ficam como estão.
const TIPOS_CONTA = { B: "Bancária", C: "Caixa", F: "Financeiro", T: "Transição" };
const TAMANHOS = { nome: 50, agencia: 10, conta: 20, titular: 100 };

const textoCampo = (v) => (v === undefined || v === null ? "" : String(v).trim());

// Monta e confere os dados da conta (inclusão: atual = null). Devolve { dados, problemas }.
async function montarDados(corpo, atual) {
    const b = corpo || {};
    const valor = (campo) => (b[campo] !== undefined ? b[campo] : atual ? atual[campo] : undefined);
    const problemas = [];

    const dados = {
        filial: helper.verificarDecodificarPk(valor("filial")),
        nome: textoCampo(valor("nome")),
        tipo_conta: textoCampo(valor("tipo_conta")).toUpperCase(),
        banco: textoCampo(valor("banco")).toUpperCase(),
        agencia: textoCampo(valor("agencia")),
        conta: textoCampo(valor("conta")),
        titular: textoCampo(valor("titular")),
    };
    const ativa = b.ativa !== undefined ? b.ativa : b.ativo !== undefined ? b.ativo : atual ? atual.ativa : "S";
    dados.ativa = ativa === "N" || ativa === false || ativa === 0 ? "N" : "S";

    if (!dados.nome) problemas.push("Descrição é obrigatória");
    if (!TIPOS_CONTA[dados.tipo_conta]) problemas.push("Tipo de conta inválido (use Bancária, Caixa, Financeiro ou Transição)");
    for (const [campo, max] of Object.entries(TAMANHOS)) {
        const rotulo = LOG.rotulos[campo];
        if (dados[campo].length > max) problemas.push(`${rotulo} aceita no máximo ${max} caracteres`);
    }

    if (!dados.filial || !/^\d+$/.test(String(dados.filial))) {
        problemas.push("Empresa / Filial é obrigatória");
    } else if (!(await Filial.findOne({ where: { codigo: dados.filial }, attributes: ["codigo"] }))) {
        problemas.push(`Empresa / Filial ${dados.filial} não encontrada`);
    }

    // Sem banco o SAX grava '000-0'
    if (!dados.banco || dados.banco === "000-0") {
        dados.banco = "000-0";
        if (dados.tipo_conta === "B") problemas.push("Banco é obrigatório para contas bancárias");
    } else if (!(await Banco.findOne({ where: { codigo: dados.banco }, attributes: ["codigo"] }))) {
        problemas.push(`Banco ${dados.banco} não encontrado`);
    }

    return { dados, problemas };
}

const camposInvalidos = (res, problemas) =>
    res.status(422).json({ message: `Revise os campos: ${problemas.join("; ")}.`, campos: problemas });

async function getSaldosAgrupados(contasIds, dataInicial, tipoContaNin) {
    if (!dataInicial || !contasIds.length) {
        return {};
    }

    const dataAnterior = new Date(dataInicial);
    dataAnterior.setDate(dataAnterior.getDate() - 1);
    const dataAnteriorStr = dataAnterior.toISOString().split('T')[0];

    const whereContas = {
        codigo: contasIds,
        ativa: 'S'
    };

    if (tipoContaNin) {
        if (typeof tipoContaNin === 'string') {
            tipoContaNin = tipoContaNin.split(',');
        }
        whereContas.tipo_conta = { [Op.notIn]: tipoContaNin };
    }

    const contasValidas = await contasMovimento.findAll({
        attributes: ['codigo'],
        where: whereContas,
        raw: true
    });

    const contasIdsFiltradas = contasValidas.map(conta => conta.codigo);

    if (!contasIdsFiltradas.length) {
        const resultados = {};
        contasIds.forEach(id => {
            resultados[id] = { saldo: 0, movimentos: [] };
        });
        return resultados;
    }

    const saldosAnteriores = await mvConta.findAll({
        attributes: [
            'conta',
            [Sequelize.literal(`SUM(if(mv_conta.credito_debito = "C", round(mv_conta.valor, 2), 0))`), 'total_creditos'],
            [Sequelize.literal(`SUM(if(mv_conta.credito_debito = "D", round(mv_conta.valor, 2), 0))`), 'total_debitos']
        ],
        where: {
            conta: contasIdsFiltradas,
            codigo: { [Op.ne]: 0 },
            conciliado: 'S',
            data_conciliacao: {
                [Op.lt]: dataAnteriorStr,
                [Op.ne]: null,
            }
        },
        group: ['conta'],
        raw: true
    });

    const resultados = {};
    saldosAnteriores.forEach(item => {
        resultados[item.conta] = {
            saldo: (parseFloat(item.total_creditos || 0) - parseFloat(item.total_debitos || 0)),
            movimentos: []
        };
    });

    contasIds.forEach(id => {
        if (!resultados[id]) {
            resultados[id] = { saldo: 0, movimentos: [] };
        }
    });

    return resultados;
}

async function getMovimentosPeriodo(contasIds, dataInicial, dataFinal, tipoContaNin) {
    if (!contasIds.length) return {};

    const whereContas = {
        codigo: contasIds,
        ativa: 'S'
    };

    if (tipoContaNin) {
        if (typeof tipoContaNin === 'string') {
            tipoContaNin = tipoContaNin.split(',');
        }
        whereContas.tipo_conta = { [Op.notIn]: tipoContaNin };
    }

    const contasValidas = await contasMovimento.findAll({
        attributes: ['codigo'],
        where: whereContas,
        raw: true
    });

    const contasIdsFiltradas = contasValidas.map(conta => conta.codigo);

    if (!contasIdsFiltradas.length) {
        const resultados = {};
        contasIds.forEach(id => {
            resultados[id] = { entradas: 0, saidas: 0 };
        });
        return resultados;
    }

    const movimentos = await mvConta.findAll({
        attributes: [
            'conta',
            [Sequelize.literal(`SUM(CASE WHEN credito_debito = 'C' AND data_conciliacao IS NOT NULL AND data_conciliacao != '0000-00-00' AND data_conciliacao != '1899-12-30' THEN valor ELSE 0 END)`), 'entradas'],
            [Sequelize.literal(`SUM(CASE WHEN credito_debito = 'D' AND data_conciliacao IS NOT NULL AND data_conciliacao != '0000-00-00' AND data_conciliacao != '1899-12-30' THEN valor ELSE 0 END)`), 'saidas']
        ],
        where: {
            conta: contasIdsFiltradas,
            conciliado: { [Op.ne]: null },
            data_conciliacao: {
                [Op.between]: [
                    new Date(dataInicial || "1970-01-01"),
                    new Date(dataFinal || new Date())
                ],
                [Op.ne]: null,
                [Op.notIn]: ['0000-00-00', '1899-12-30']
            }
        },
        group: ['conta'],
        raw: true
    });

    const resultados = {};
    movimentos.forEach(item => {
        resultados[item.conta] = {
            entradas: parseFloat(item.entradas || 0),
            saidas: parseFloat(item.saidas || 0)
        };
    });

    contasIds.forEach(id => {
        if (!resultados[id]) {
            resultados[id] = { entradas: 0, saidas: 0 };
        }
    });

    return resultados;
}

module.exports.index = async function (req, res) {
    try {
        const offset = typeof req.query.offset === "undefined" ? 0 : parseInt(req.query.offset);
        const limit = typeof req.query.limit === "undefined" ? 100 : parseInt(req.query.limit);
        let campo = "codigo";
        let ordem = "desc";

        if (typeof req.query.ordem !== "undefined") {
            const reqOrdem = JSON.parse(req.query.ordem);
            if (reqOrdem[0].campo) campo = reqOrdem[0].campo;
            if (reqOrdem[0].ordem) ordem = reqOrdem[0].ordem;
        }

        // Construção do where dinamicamente
        const where = {};

        if (req.query.filial && req.query.filial !== "") {
            where.filial = req.query.filial;
        } else if (req.supervisor === 'N') {
            const UsuarioFilial = require("../../models/vendas/usuario_filial");
            const filiaisPermitidas = await UsuarioFilial.findAll({
                where: { id_usuario: req.userId },
                attributes: ['id_filial']
            });
            const idsFiliais = filiaisPermitidas.map(f => f.id_filial);
            where.filial = { [Op.in]: idsFiliais.length > 0 ? idsFiliais : [-1] };
        }

        if (req.query.ativa && req.query.ativa !== "") {
            where.ativa = req.query.ativa;
        }

        if (typeof req.query.open_finance !== "undefined" && req.query.open_finance !== "") {
            const ofVal = req.query.open_finance;
            where.open_finance = (ofVal === 'true' || ofVal === '1' || ofVal === 1 || ofVal === true);
        }

        if (req.query.tipo_conta && req.query.tipo_conta !== "") {
            let tiposConta = req.query.tipo_conta;
            // Se for string, pode ser single value ou múltiplos separados por vírgula
            if (typeof tiposConta === 'string') {
                tiposConta = tiposConta.split(',');
            }
            
            if (tiposConta.length === 1) {
                where.tipo_conta = tiposConta[0];
            } else {
                where.tipo_conta = { [Op.in]: tiposConta };
            }
        }

        // Interpretação do parâmetro tipo_conta__nin
        if (req.query.tipo_conta__nin) {
            let tipoContaNin = req.query.tipo_conta__nin;
            // Garantir que tipoContaNin seja um array
            if (typeof tipoContaNin === 'string') {
                tipoContaNin = tipoContaNin.split(',');
            }
            where.tipo_conta = { [Op.notIn]: tipoContaNin };
        }

        if (typeof req.query.texto !== "undefined" && req.query.texto !== "") {
            let txt = req.query.texto;
            if (['"', ",", ".", "+", "-", "*"].includes(txt.substring(txt.length - 1))) {
                where.codigo = helper.verificarDecodificarPk(txt.substring(0, txt.length - 1));
            } else {
                // buscaTexto devolve uma lista de condições (cada palavra em descrição ou titular)
                where[Op.and] = helper.buscaTexto(txt, ["nome", "titular"]);
            }
        }

        // Consulta principal
        const queryOptions = {
            where: where,
            order: [[campo, ordem]]
        };

        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }

        // Obter contas e contagem em paralelo
        const [contasMovimentoCount, contas] = await Promise.all([
            contasMovimento.count({ where }),
            contasMovimento.findAll(queryOptions)
        ]);

        const contasIds = contas.map(conta => conta.codigo);

        // Obter todos os dados em consultas paralelas agrupadas
        const [saldosAnteriores, movimentosPeriodo] = await Promise.all([
            getSaldosAgrupados(contasIds, req.query.data_inicial, req.query.tipo_conta__nin),
            getMovimentosPeriodo(contasIds, req.query.data_inicial, req.query.data_final, req.query.tipo_conta__nin)
        ]);

        // Montar resposta
        const contasCompleto = contas.map(conta => {
            const contaJson = conta.toJSON();
            const contaId = conta.codigo;

            const saldoAnterior = saldosAnteriores[contaId]?.saldo || 0;
            const { entradas = 0, saidas = 0 } = movimentosPeriodo[contaId] || {};
            const saldoAtual = saldoAnterior + entradas - saidas;
            contaJson.movimentos = {
                entradas,
                saidas,
                saldo: saldoAtual,
                saldo_anterior: saldoAnterior
            };
            contaJson.saldo_conciliado = saldoAtual;
            return contaJson;
        });

        res.json({
            total: contasMovimentoCount,
            data: contasCompleto,
        });
    } catch (error) {
        console.error("Erro ao buscar Contas Movimento:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};


module.exports.read = async function (req, res) {
    try {
        const conta = await contasMovimento.findOne({
            where: { codigo: helper.verificarDecodificarPk(req.params.id) },
        });

        if (!conta) {
            return res.status(404).json({ message: "Contas Movimento não encontrado." });
        }

        // Obtém saldo anterior usando a função existente getSaldosAgrupados
        const dataAtual = new Date();
        const dataAtualStr = dataAtual.toISOString().split('T')[0];
        
        // Chama a função getSaldosAgrupados que já existe
        const saldosAnteriores = await getSaldosAgrupados(
            [conta.codigo], 
            dataAtualStr, 
            null
        );
        
        const saldoAnterior = saldosAnteriores[conta.codigo]?.saldo || 0;

        // Resto do código permanece igual...
        // Busca movimentos do mês atual
        const primeiroDiaMes = new Date(dataAtual.getFullYear(), dataAtual.getMonth(), 1);
        const movimentosMesAtual = await mvConta.findAll({
            where: {
                conta: conta.codigo,
                data_mvto: {
                    [Op.gte]: primeiroDiaMes,
                    [Op.lte]: dataAtual
                }
            },
            order: [['data_mvto', 'ASC']]
        });

        // Calcula entradas e saídas do mês atual
        let totalEntradas = 0;
        let totalSaidas = 0;

        movimentosMesAtual.forEach((mov) => {
            if (mov.credito_debito === "C") {
                totalEntradas += parseFloat(mov.valor) || 0;
            } else if (mov.credito_debito === "D") {
                totalSaidas += parseFloat(mov.valor) || 0;
            }
        });

        let filial = null;
        if (conta.filial) {
        filial = await Filial.findOne({ where: { codigo: conta.filial } });
        }

        let banco = null
        if (conta.banco) {
            banco = await Banco.findOne({ where: { codigo: conta.banco }});
        }

        // Calcula saldo atual
        const saldoAtual = saldoAnterior + totalEntradas - totalSaidas;

        const contaCompleta = {
            ...conta.toJSON(),
            filial: filial ? filial.toJSON() : null,
            banco: banco ? banco.toJSON() : null,
            movimentos: {
                entradas: totalEntradas,
                saidas: totalSaidas,
                saldo: saldoAtual,
                saldo_anterior: saldoAnterior,
            },
        };

        res.json(contaCompleta);
    } catch (error) {
        console.error("Erro ao buscar Contas Movimento:", error);
        res.status(500).json({ error: "Erro interno no servidor" });
    }
};

module.exports.create = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, "cadastrar contas movimento", "Novo (122.02)");

    try {
        const { dados, problemas } = await montarDados(req.body, null);
        if (problemas.length) return camposInvalidos(res, problemas);
        const contas_movimento = await contasMovimento.create(dados);
        await auditoria.registrar(req, { ...LOG, registroId: contas_movimento.get("codigo"), acao: "I", depois: paraLog(contas_movimento), descricao: contas_movimento.nome });
        res.json(contas_movimento);
    } catch (erro) {
        console.log(erro);
        res.status(500).send({ message: "Erro ao cadastrar a conta movimento.", erro: erro.message || erro });
    }
};

module.exports.update = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "alterar contas movimento", "Alterar (122.03)");

    const id = req.params.id;
    try {
        const foundItem = await contasMovimento.findOne({
            where: { codigo: helper.verificarDecodificarPk(id) },
        });
        if (!foundItem) {
            return res.status(404).send({ message: `Contas Movimento ${id} não encontrado.` });
        }

        const { dados, problemas } = await montarDados(req.body, foundItem.get({ plain: true }));
        if (problemas.length) return camposInvalidos(res, problemas);

        const antes = paraLog(foundItem);
        await foundItem.update(dados);
        await auditoria.registrar(req, { ...LOG, registroId: foundItem.get("codigo"), acao: "A", antes, depois: paraLog(foundItem), descricao: foundItem.nome });
        res.send({ message: `Contas Movimento ${id} atualizado.` });
    } catch (err) {
        console.log(err);
        res.status(500).send({ message: "Erro na atualização do Contas Movimento " + id });
    }
};

module.exports.delete = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, "excluir contas movimento", "Excluir (122.04)");

    const id = req.params.id;
    const list_ids = id.split(",").map((value) => helper.verificarDecodificarPk(value));

    try {
        // Conta com movimentos não pode ser excluída: o caminho é inativar
        const comMovimento = await mvConta.findAll({
            attributes: ["conta", [Sequelize.fn("COUNT", Sequelize.col("conta")), "qtd"]],
            where: { conta: { [Op.in]: list_ids } },
            group: ["conta"],
            raw: true,
        });
        if (comMovimento.length) {
            const lista = comMovimento.map((m) => `conta ${m.conta} (${m.qtd} movimento${Number(m.qtd) === 1 ? "" : "s"})`).join(", ");
            return res.status(409).json({ message: `Conta movimento com movimentos não pode ser excluída; inative-a. ${lista}` });
        }

        const excluidas = await contasMovimento.findAll({ where: { codigo: { [Op.in]: list_ids } } });
        const num = await contasMovimento.destroy({ where: { codigo: { [Op.in]: list_ids } } });
        for (const antes of excluidas) {
            await auditoria.registrar(req, { ...LOG, registroId: antes.get("codigo"), acao: "E", antes: paraLog(antes), descricao: antes.nome });
        }
        if (num > 0) return res.send({ message: `Contas Movimento(s) ${id} removido(s).` });
        res.status(404).send({ message: `Contas Movimento(s) ${id} não encontrado(s)!` });
    } catch (err) {
        // Conta usada em tipos de recebimento, depósitos, cartões etc. (chave estrangeira do banco)
        if (err && err.name === "SequelizeForeignKeyConstraintError") {
            return res.status(409).json({ message: "Conta movimento em uso (tipos de recebimento, depósitos, cartões ou antecipações) não pode ser excluída; inative-a." });
        }
        console.log(err);
        res.status(500).send({ message: "Erro na remoção do(s) Contas Movimento(s) " + id });
    }
};

// URL de Homologação da TecnoSpeed:
const BASE_URL_OPENFINANCE = 'https://staging.pagamentobancario.com.br/api/v1';

// URL de Produção da TecnoSpeed (comentado para homologação):
// const BASE_URL_OPENFINANCE = 'https://api.pagamentobancario.com.br/api/v1';

module.exports.openFinance = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "habilitar o Open Finance em contas movimento", "Alterar (122.03)");

    try {
        const id = helper.verificarDecodificarPk(req.params.id);

        // Busca a conta de movimento
        const conta = await contasMovimento.findOne({ where: { codigo: id } });
        if (!conta) {
            return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
        }

        // Só pode ativar e cadastrar no Open Finance contas do tipo B
        if (conta.tipo_conta !== 'B') {
            return res.status(400).json({
                message: "Apenas contas de movimento do tipo Bancária (B) podem ser habilitadas no Open Finance."
            });
        }

        // Não permitir cadastrar conta que já esteja com open_finance = true
        if (conta.open_finance === true || conta.open_finance === 1 || conta.open_finance === '1') {
            return res.status(400).json({
                message: "Esta conta já está Habilitada no Open Finance"
            });
        }

        // Busca a empresa/filial vinculada à conta
        const empresa = await Filial.findOne({ where: { codigo: conta.filial } });
        if (!empresa) {
            return res.status(404).json({ message: `Empresa da filial ${conta.filial} não encontrada!` });
        }

        // Tratamento dos dados para envio ao Open Finance
        const cnpjLimpo = String(empresa.cnpj || '').replace(/\D/g, '');
        const cepLimpo = String(empresa.cep || '').replace(/\D/g, '');

        const headers = {
            'cnpjsh': '15551588000149',
            'tokensh': 'd0a7c35f9d7092c10da23f05c32bb36f',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
            'Accept': 'application/json, text/plain, */*',
            'Content-Type': 'application/json'
        };

        // Dados do Pagador (Payer)
        const payerPayload = {
            name: empresa.razao_social,
            cpfCnpj: cnpjLimpo,
            neighborhood: empresa.endereco || empresa.bairro || '',
            addressNumber: String(empresa.numero || ''),
            zipcode: cepLimpo,
            state: empresa.estado || '',
            city: empresa.cidade || '',
            statementActived: true
        };

        // Envio do cadastro de Pagador
        try {
            const payerPostResponse = await fetch(`${BASE_URL_OPENFINANCE}/payer`, {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(payerPayload)
            });

            // Se o pagador já existe ou requer ativação via PUT
            if (!payerPostResponse.ok) {
                const putHeaders = {
                    ...headers,
                    'payercpfcnpj': cnpjLimpo
                };

                await fetch(`${BASE_URL_OPENFINANCE}/payer`, {
                    method: 'PUT',
                    headers: putHeaders,
                    body: JSON.stringify({ statementActived: true })
                });
            }
        } catch (errPayer) {
            console.error("Erro na comunicação com o Pagador Open Finance:", errPayer);
        }

        // Tratamento dos dados da Conta
        const bancoStr = String(conta.banco || '').trim();
        const partesBanco = bancoStr.split('-');
        let bankCode = partesBanco[0] ? partesBanco[0].trim() : '';
        if (bankCode && bankCode.length < 3) {
            bankCode = bankCode.padStart(3, '0');
        }
        const agencyDigit = partesBanco[1] ? partesBanco[1].trim() : '';
        const agency = String(conta.agencia || '').trim();

        const contaStr = String(conta.conta || '').trim();
        const partesConta = contaStr.split('-');
        const accountNumber = partesConta[0] ? partesConta[0].trim() : '';
        const accountNumberDigit = partesConta[1] ? partesConta[1].trim() : '';

        const accountHeaders = {
            ...headers,
            'payercpfcnpj': cnpjLimpo
        };

        const accountData = {
            bankCode: bankCode,
            agency: agency,
            accountNumber: accountNumber,
            convenioNumber: "22",
            remessaSequential: 0,
            statementActived: true
        };

        if (agencyDigit) {
            accountData.agencyDigit = agencyDigit;
        }
        if (accountNumberDigit) {
            accountData.accountNumberDigit = accountNumberDigit;
            accountData.accountDac = accountNumberDigit;
        }

        const accountPayload = [accountData];

        // Envio do cadastro da Conta (Account)
        const accountResponse = await fetch(`${BASE_URL_OPENFINANCE}/account`, {
            method: 'POST',
            headers: accountHeaders,
            body: JSON.stringify(accountPayload)
        });

        let accountResult = null;
        const textResult = await accountResponse.text();
        try {
            accountResult = JSON.parse(textResult);
        } catch (e) {
            accountResult = null;
        }

        if (!accountResponse.ok) {
            let errorMsg = "Erro ao cadastrar conta no Open Finance";
            if (accountResult && Array.isArray(accountResult.errors) && accountResult.errors.length > 0) {
                errorMsg = accountResult.errors.map(e => e.message).join("; ");
            } else if (accountResult && (accountResult.message || accountResult.error)) {
                errorMsg = accountResult.message || accountResult.error;
            } else if (accountResponse.status === 403) {
                errorMsg = "Acesso negado pelo servidor da TecnoSpeed (HTTP 403 Forbidden). O IP de saída deste ambiente precisa estar liberado na whitelist da TecnoSpeed ou verifique as credenciais da Software House.";
            } else if (textResult && !textResult.trim().startsWith('<')) {
                errorMsg = textResult;
            }

            return res.status(accountResponse.status || 400).json({
                message: errorMsg,
                details: accountResult || { status: accountResponse.status, statusText: accountResponse.statusText }
            });
        }

        // Extração do link do Open Finance e identificadores
        let openfinanceLink = "";
        let accountHash = "";
        let openfinanceId = "";
        if (accountResult && Array.isArray(accountResult.accounts) && accountResult.accounts.length > 0) {
            const acc = accountResult.accounts[0];
            openfinanceLink = acc.openfinanceLink || "";
            accountHash = acc.accountHash || "";
            openfinanceId = acc.openfinanceId || "";
        } else if (accountResult && accountResult.openfinanceLink) {
            openfinanceLink = accountResult.openfinanceLink;
            accountHash = accountResult.accountHash || "";
            openfinanceId = accountResult.openfinanceId || "";
        }

        // Se o accountHash foi gerado, persiste na conta
        if (accountHash) {
            try {
                await contasMovimento.update(
                    { openfinance_hash: accountHash },
                    { where: { codigo: id } }
                );
            } catch (eHash) {
                console.error("Erro ao registrar openfinance_hash na conta:", eHash);
            }
        }

        // Retorna o link do Open Finance gerado e o accountHash para validação posterior
        return res.json({
            success: true,
            openfinanceLink: openfinanceLink,
            accountHash: accountHash,
            openfinanceId: openfinanceId,
            account: accountResult.accounts ? accountResult.accounts[0] : null,
            message: "Conta registrada no Open Finance. Prossiga com a conexão no conector."
        });

    } catch (error) {
        console.error("Erro interno ao habilitar Open Finance:", error);
        return res.status(500).json({
            message: "Erro interno no servidor ao processar o Open Finance",
            error: error.message
        });
    }
};

module.exports.confirmarOpenFinance = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, "habilitar o Open Finance em contas movimento", "Alterar (122.03)");

    try {
        const id = helper.verificarDecodificarPk(req.params.id);
        const { accountHash, openfinanceId: openfinanceIdBody } = req.body || {};

        let openfinanceIdFinal = openfinanceIdBody || null;
        let accountHashFinal = accountHash || null;

        // Se accountHash não veio no payload, busca na conta previamente gravada
        if (!accountHashFinal) {
            const contaExistente = await contasMovimento.findOne({ where: { codigo: id } });
            if (contaExistente && contaExistente.openfinance_hash) {
                accountHashFinal = contaExistente.openfinance_hash;
            }
        }

        // Se ainda não temos o openfinanceId recebido via payload/evento, consulta a TecnoSpeed via GET /account/:accountHash
        if (!openfinanceIdFinal && accountHashFinal) {
            const conta = await contasMovimento.findOne({ where: { codigo: id } });
            if (!conta) {
                return res.status(404).json({ message: `Conta movimento ${id} não encontrada!` });
            }

            const empresa = await Filial.findOne({ where: { codigo: conta.filial } });
            const cnpjLimpo = empresa ? String(empresa.cnpj || '').replace(/\D/g, '') : '';

            const headers = {
                'cnpjsh': '15.551.588/0001-49',
                'tokensh': 'd0a7c35f9d7092c10da23f05c32bb36f',
                'payercpfcnpj': cnpjLimpo,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0',
                'Accept': 'application/json, text/plain, */*'
            };

            try {
                const getAccountResponse = await fetch(`${BASE_URL_OPENFINANCE}/account/${accountHashFinal}`, {
                    method: 'GET',
                    headers: headers
                });

                if (getAccountResponse.ok) {
                    const getData = await getAccountResponse.json();
                    const accObj = getData.accounts || getData;
                    if (accObj) {
                        openfinanceIdFinal = accObj.openfinanceId || accObj.openFinanceId || null;
                        if (!accountHashFinal && accObj.accountHash) {
                            accountHashFinal = accObj.accountHash;
                        }
                    }
                }
            } catch (errGet) {
                console.error("Erro ao consultar conta na TecnoSpeed:", errGet);
            }
        }

        // Só pode mudar o campo OPEN_FINANCE = true se a habilitação for concluída e retornar openfinanceId
        if (!openfinanceIdFinal) {
            return res.status(400).json({
                success: false,
                message: "A habilitação do Open Finance não foi concluída. Necessário realizar todos os passos para habilitação."
            });
        }

        // Atualiza a conta definindo OPEN_FINANCE = true, OPENFINANCE_HASH e OPENFINANCE_ID
        const dadosAtualizacao = {
            open_finance: true,
            openfinance_id: openfinanceIdFinal
        };

        if (accountHashFinal) {
            dadosAtualizacao.openfinance_hash = accountHashFinal;
        }

        const contaAntes = await contasMovimento.findOne({ where: { codigo: id } });
        const antes = paraLog(contaAntes);

        await contasMovimento.update(
            dadosAtualizacao,
            { where: { codigo: id } }
        );

        if (contaAntes) {
            await contaAntes.reload();
            await auditoria.registrar(req, { ...LOG, registroId: contaAntes.get("codigo"), acao: "A", antes, depois: paraLog(contaAntes), descricao: contaAntes.nome });
        }

        return res.json({
            success: true,
            openfinanceId: openfinanceIdFinal,
            accountHash: accountHashFinal,
            message: "Conta habilitada no Open Finance com sucesso!"
        });

    } catch (error) {
        console.error("Erro ao confirmar Open Finance:", error);
        return res.status(500).json({
            message: "Erro interno no servidor ao confirmar o Open Finance",
            error: error.message
        });
    }
};