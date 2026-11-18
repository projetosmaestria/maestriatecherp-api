const b = require('./baixa/banco');

/*
 * Contas movimento ativas no Open Finance da empresa da requisição (consulta da tela "Open Finance" do xkey chamados,
 * que chama /cnpj/<cnpj>/open_finance_contas_ativas em cada empresa habilitada, na API dela).
 * Mesma regra das rotinas do Open Finance: ATIVA = 'S', OPEN_FINANCE = 1 e com OPENFINANCE_HASH.
 * Agrupa por filial (o mesmo banco pode ter várias empresas/CNPJs). Não devolve hash nem id do Open Finance.
 */

const soDigitos = (v) => String(v || '').replace(/\D/g, '');

async function listar() {
    const linhas = await b.consultar(
        `SELECT c.CODIGO AS codigo, c.NOME AS nome, c.BANCO AS banco, c.AGENCIA AS agencia, c.CONTA AS conta, c.FILIAL AS filial,
                e.RAZAO_SOCIAL AS razao_social, e.NOME_FANTASIA AS nome_fantasia, e.CNPJ AS cnpj
           FROM ${b.FIN()}.ct_mvto c
           LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = c.FILIAL
          WHERE c.ATIVA = 'S' AND IFNULL(c.OPEN_FINANCE, 0) = 1 AND IFNULL(c.OPENFINANCE_HASH, '') <> ''
          ORDER BY c.FILIAL, c.NOME`
    );

    const empresas = new Map();
    for (const c of linhas) {
        const filial = Number(c.filial) || 0;
        if (!empresas.has(filial)) {
            empresas.set(filial, {
                filial,
                cnpj: soDigitos(c.cnpj),
                razao_social: String(c.razao_social || '').trim(),
                nome_fantasia: String(c.nome_fantasia || '').trim(),
                contas: [],
            });
        }
        empresas.get(filial).contas.push({
            codigo: Number(c.codigo),
            nome: String(c.nome || '').trim(),
            banco: String(c.banco || '').trim(),
            agencia: String(c.agencia || '').trim(),
            conta: String(c.conta || '').trim(),
        });
    }
    return { empresas: [...empresas.values()], total_contas: linhas.length };
}

module.exports = { listar };
