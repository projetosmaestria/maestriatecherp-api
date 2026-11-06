// Ajuste automático da tabela avisoslog (utils/notificacao.js): bases sem o script_notificacoes.sql
// recebem só as colunas e o índice que faltam, uma vez por empresa.
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn() }));
jest.mock('../../databases/fachada', () => ({ aoAbrirEmpresa: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({
    porEmpresa: (criar) => { const objeto = criar(); return () => objeto; },
}));

const xlog = require('../../databases/sq_xlog');
const notificacao = require('../../utils/notificacao');

const ANTIGAS = ['ID', 'USUARIO_ID', 'DATA_AVISO', 'HORA_AVISO', 'HISTORICO', 'USUARIO_ALERTADO', 'VISUALIZADO_USUARIO', 'DATA_VISUALIZADO', 'HORA_VISUALIZADO'];

function banco({ colunas, indice }) {
    xlog.query.mockReset();
    xlog.query.mockImplementation(async (sql) => {
        if (sql.includes('information_schema.COLUMNS')) return colunas.map((nome) => ({ nome }));
        if (sql.includes('information_schema.STATISTICS')) return indice ? [{ 1: 1 }] : [];
        if (sql.startsWith('INSERT')) return [7];
        return [];
    });
}
const alteracoes = () => xlog.query.mock.calls.map(([sql]) => sql).filter((sql) => sql.startsWith('ALTER TABLE'));

test('base do desktop sem as colunas do SAX Web: cria as colunas, o índice e grava o aviso', async () => {
    banco({ colunas: ANTIGAS, indice: false });
    const id = await notificacao.criar(1, { titulo: 'Teste' });
    expect(id).toBe(7);
    const [colunas, indice] = alteracoes();
    expect(colunas).toMatch(/ADD COLUMN SITUACAO CHAR\(1\) NOT NULL DEFAULT 'C'/);
    expect(colunas).toMatch(/ADD COLUMN TIPO /);
    expect(colunas).toMatch(/ADD COLUMN EXPIRA_EM /);
    expect(indice).toMatch(/IDX_AVISOSLOG_USUARIO/);
    // Ajusta uma vez só por empresa
    await notificacao.criar(1, { titulo: 'Outro' });
    expect(alteracoes()).toHaveLength(2);
});
