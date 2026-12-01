import { error } from 'node:console';
import { access,constants, existsSync, readdirSync, readFileSync,readdir } from 'node:fs';
import path from 'node:path';
import decompress from 'decompress';
import { PROJECTS_DIR } from '../../src/config/config.js';
import { mkdir,readFile,stat } from 'node:fs/promises';
import crypto from "node:crypto"
import { trusted, Types } from 'mongoose';
import extract from 'extract-zip';
import { type } from 'node:os';
import { start } from 'node:repl';
import { searchFile } from '../../src/utils/helper.js';
import { ProjectConfigAccumulator } from './projectConfig.js';
import { portAllocator } from '../../lib/portAllocator.js';
import { urlGenerator } from './urlGenerator.js';
import { reverseProxy } from './reverseproxy.js';
import { containerGeneration } from './containerGeneration.js';
import { ProjectTypeDetector } from './projectTypeDetector.js';



export async function projectDetector(filePath, projectPath){
           
            
            await mkdir(projectPath, {recursive:true})
            await extract(filePath, {dir:projectPath})

            const configFile = await ProjectTypeDetector(projectPath)
            
            const mainPath = await searchFile(projectPath, configFile)
            
            const filteringPath = mainPath.indexOf(`/${configFile}`)
            const filteredPath = mainPath.substr(0,filteringPath)
            console.log(filteredPath)

            const configInfo = await ProjectConfigAccumulator(projectPath)
            const port =await portAllocator()
            
            const containerInfo =  await containerGeneration(configInfo,filteredPath,port)
            
           

    

            
            // await reverseProxy("heyman",port,"127.0.0.1")
            
            
            


            
}
