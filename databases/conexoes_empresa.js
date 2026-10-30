const Sequelize = require('sequelize');
const bancoEmpresa = require('../utils/banco_empresa');
const { servidorDaEmpresa } = require('../services/geral/empresa_cnpj');

/*
 * Conexões de cada empresa: um Sequelize por banco (${prefixo}_principal, _publico...), criado na
 * primeira consulta da empresa. Com várias empresas, as que ficam sem uso por DB_OCIOSO_MIN minutos
 * (padrão 30) têm as conexões fechadas; voltam a abrir na próxima consulta.
 */

const conjuntos = new Map();

// Só principal e producao gravam datas com o fuso de Brasília (como nas conexões de uma empresa só)
const COM_FUSO = ['principal', 'producao'];

function opcoes(servidor, sufixo) {
    return {
        dialect: 'mysql',
        logging: false,
        host: servidor.host,
        port: servidor.port,
        ...(COM_FUSO.includes(sufixo) ? { timezone: '-03:00' } : {}),
        define: {
            timestamps: false,
            freezeTableName: true
        },
        dialectOptions: {
            connectTimeout: 60000,
            enableKeepAlive: true,
            keepAliveInitialDelay: 10000
        },
        pool: {
            max: Number(process.env.DB_POOL_MAX) || (bancoEmpresa.multiEmpresa() ? 5 : 10),
            min: 0,
            acquire: 60000,
            idle: 30000,
            evict: 10000
        }
    };
}

function criarConjunto(empresa) {
    const servidor = servidorDaEmpresa(empresa);
    const sequelizes = {};
    return {
        empresa,
        modelos: new Map(),
        aplicadas: 0,
        rotinas: 0,
        usadoEm: Date.now(),
        sequelize(sufixo) {
            if (!sequelizes[sufixo]) {
                sequelizes[sufixo] = new Sequelize(`${empresa.prefixo}_${sufixo}`, servidor.user, servidor.password, opcoes(servidor, sufixo));
            }
            return sequelizes[sufixo];
        },
        fechar: () => Promise.all(Object.values(sequelizes).map((s) => s.close().catch(() => {}))),
    };
}

function obter(empresa) {
    const chave = bancoEmpresa.chave(empresa);
    let conjunto = conjuntos.get(chave);
    if (!conjunto) {
        conjunto = criarConjunto(empresa);
        conjuntos.set(chave, conjunto);
    }
    conjunto.usadoEm = Date.now();
    return conjunto;
}

if (bancoEmpresa.multiEmpresa()) {
    const ociosoMs = (Number(process.env.DB_OCIOSO_MIN) || 30) * 60 * 1000;
    setInterval(() => {
        const limite = Date.now() - ociosoMs;
        for (const [chave, conjunto] of conjuntos) {
            if (conjunto.usadoEm < limite) {
                conjuntos.delete(chave);
                conjunto.fechar();
            }
        }
    }, 5 * 60 * 1000).unref();
}

module.exports = { obter };
