const { QueryTypes } = require('sequelize');

/*
 * AnyMarket — pendências do catálogo postas pelos cadastros da web (etapa 2), onde o desktop punha
 * (InserePendenciaIntegracaoAnyMarket, uFuncoesIntegracoes.pas):
 *   Produtos (incluir/alterar)          PRODUTO, ou GRADE quando o produto é variação de uma grade marcada;
 *   Grades (incluir/alterar)            GRADE;
 *   fotos do produto / da grade         FOTO_PRODUTO / FOTO_GRADE (foto da variação de grade marcada = FOTO_GRADE);
 *   Setores (incluir/alterar, SITE = S) SETOR_ESTOQUE.
 * Marca, grupo, subgrupo e categoria já entram pela rotina comum dos cadastros (services/geral/cadastro_integracoes.js,
 * com NO_SITE).
 *
 * Regras (as do desktop, sem o Exit que parava o laço das empresas na primeira sem marcação): uma pendência por empresa com
 * a integração ativa; cadastro só com "Enviar o catálogo" (INTEGRAR_PRODUTO = S) e o registro marcado na empresa com
 * "Integrar" e "Atualizar cadastro" (ATUALIZAR_CADASTRO_PRODUTO = S); fotos com o registro marcado (o desktop punha a
 * foto de qualquer produto na fila). Falha aqui nunca impede a gravação do cadastro: só vai para o console.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });

async function empresasAtivas() {
    return consultar(`SELECT EMPRESA_ID AS empresa, IFNULL(INTEGRAR_PRODUTO, 'S') AS catalogo FROM ${B('principal')}.integracao_anymarket WHERE ATIVO = 'S' AND EMPRESA_ID > 0`);
}

async function marcacao(tipo, id, empresa) {
    const [tabela, coluna] = tipo === 'grade' ? ['grade_anymarket_filial', 'GRADE_ID'] : ['produto_anymarket_filial', 'PRODUTO_ID'];
    const [l] = await consultar(`SELECT INTEGRAR_ANYMARKET AS integrar, IFNULL(ATUALIZAR_CADASTRO_PRODUTO, 'N') AS atualizar FROM ${B('publico')}.${tabela}
        WHERE ${coluna} = :id AND EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { id: Number(id), empresa: Number(empresa) });
    return l ? { integrar: l.integrar === 'S', atualizar: l.atualizar === 'S' } : { integrar: false, atualizar: false };
}

async function gradeDoProduto(codigo) {
    const [l] = await consultar(`SELECT IFNULL(GRADE, 0) AS grade FROM ${B('publico')}.cad_prod WHERE CODIGO = :c`, { c: Number(codigo) });
    return l ? Number(l.grade) || 0 : 0;
}

/** Põe as pendências na fila. Devolve [{ empresa, objeto, id }] (testes). */
async function executar(trabalho, rotulo) {
    try { return await trabalho(); } catch (erro) {
        console.error(`[anymarket] fila do catálogo (${rotulo}):`, erro.message);
        return [];
    }
}

/** Cadastro do produto alterado (ou incluído). fotos = true: também as fotos (foto incluída, ordenada ou removida). */
function produto(codigo, { cadastro = true, fotos = false } = {}) {
    return executar(async () => {
        const postas = [];
        const dados = require('./catalogo_dados');
        const grade = await gradeDoProduto(codigo);
        for (const e of await empresasAtivas()) {
            if (e.catalogo !== 'S') continue;
            const g = grade ? await marcacao('grade', grade, e.empresa) : null;
            if (g && g.integrar) {
                if (cadastro && g.atualizar) postas.push({ empresa: e.empresa, objeto: 'GRADE', id: grade });
                if (fotos) postas.push({ empresa: e.empresa, objeto: 'FOTO_GRADE', id: grade });
            } else {
                const m = await marcacao('produto', codigo, e.empresa);
                if (cadastro && m.integrar && m.atualizar) postas.push({ empresa: e.empresa, objeto: 'PRODUTO', id: Number(codigo) });
                if (fotos && m.integrar) postas.push({ empresa: e.empresa, objeto: 'FOTO_PRODUTO', id: Number(codigo) });
            }
        }
        for (const p of postas) await dados.enfileirar(p.empresa, p.objeto, p.id);
        return postas;
    }, `produto ${codigo}`);
}

function grade(codigo, { cadastro = true, fotos = false } = {}) {
    return executar(async () => {
        const postas = [];
        const dados = require('./catalogo_dados');
        for (const e of await empresasAtivas()) {
            if (e.catalogo !== 'S') continue;
            const m = await marcacao('grade', codigo, e.empresa);
            if (cadastro && m.integrar && m.atualizar) postas.push({ empresa: e.empresa, objeto: 'GRADE', id: Number(codigo) });
            if (fotos && m.integrar) postas.push({ empresa: e.empresa, objeto: 'FOTO_GRADE', id: Number(codigo) });
        }
        for (const p of postas) await dados.enfileirar(p.empresa, p.objeto, p.id);
        return postas;
    }, `grade ${codigo}`);
}

const fotosProduto = (codigo) => produto(codigo, { cadastro: false, fotos: true });
const fotosGrade = (codigo) => grade(codigo, { cadastro: false, fotos: true });

/** Setor marcado para o site (SITE = S): o local de estoque na AnyMarket, em cada empresa com a integração ativa. */
function setor(codigo) {
    return executar(async () => {
        const [s] = await consultar(`SELECT IFNULL(SITE, 'N') AS site FROM ${B('principal')}.setores WHERE CODIGO = :c`, { c: Number(codigo) });
        if (!s || s.site !== 'S') return [];
        const dados = require('./catalogo_dados');
        const postas = (await empresasAtivas()).map((e) => ({ empresa: e.empresa, objeto: 'SETOR_ESTOQUE', id: Number(codigo) }));
        for (const p of postas) await dados.enfileirar(p.empresa, p.objeto, p.id);
        return postas;
    }, `setor ${codigo}`);
}

module.exports = { produto, grade, fotosProduto, fotosGrade, setor };
